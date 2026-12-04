import { guardedAutomationSend } from "./automation-send-guard.mjs";
import { F as getSafeSinceTime, I as createMessageRepository, Is as eq, ac as invalidateCacheKeys, fa as isSmartResponseDelayOption, hl as createEnv, jc as zod_default, kc as applySpintax, oc as withCache, pn as db, rc as simpleQueue, t as logger$1, wn as whatsappFlowModel, wo as channelTypes, yc as getChildLogger, yo as resolveChannelConversationId } from "./logger-WA4SD-MW.mjs";
import { Gr as workspaceService, Hn as contactInboxService, Ln as emit, Nr as adsConversionService, Qa as ChannelError, Qt as normalizeError, Ri as RealtimeEventType, Ua as getWhatsappCallPermissionRequest, Vr as publishToWorkspaceParty, _i as commentAutomationAnalyticsService, ca as parseSdkError, cn as contactService, en as aiAgentService, gr as webhookChannelOrigin, kn as conversationService, p as whatsappCallPermissionService, ro as ChannelErrorCategory, wi as trackingResponseTypes, zr as broadcastToWorkspaceParty } from "./src-BXXRnljI.mjs";
import { C as IntegrationJobAction, It as isBulkOutboundMetadata, St as messageEventTypeSchema, T as integrationQueue, Un as stepTypes, Xn as ChatJobAction, Zn as chatQueue, er as AIJobAction, ht as resolveStackFrames, nr as aiAgentQueue } from "./src-C4zutKJI.mjs";
import { i as resolveIntegrationContextFromContactInbox, t as allIntegrations } from "./integrations-BQhPi0dZ.mjs";
import { a as contactVariableService } from "./src-DCiSyjmo.mjs";
import { createHash } from "node:crypto";

//#region ../../packages/automated-response/src/constants.ts
const getFlowActionKeyPart = (entity) => typeof entity === "string" ? entity : entity.id;
const getKey = (props) => `automated-response:${props.conversationId}-${props.contactInboxId}:messages`;
const getFlowActionKey = (props) => {
	const actionHash = createHash("sha256").update(props.action).digest("hex").slice(0, 16);
	return `automated-response:flow-action:${getFlowActionKeyPart(props.conversationId)}-${getFlowActionKeyPart(props.contactInboxId)}:${actionHash}`;
};

//#endregion
//#region ../../packages/automated-response/src/lib/logger.ts
const logger = getChildLogger("AutomatedResponse");

//#endregion
//#region ../../packages/automated-response/src/keys.ts
const keys = () => createEnv({
	server: {
		AUTOMATED_RESPONSE_TTL_SECONDS: zod_default.coerce.number().default(2),
		AUTOMATED_RESPONSE_DELAY_SECONDS: zod_default.coerce.number().default(2)
	},
	runtimeEnv: process.env
});
const env = keys();

//#endregion
//#region ../../packages/automated-response/src/smart-delay.ts
const isSmartDelayEligible = (input) => isSmartResponseDelayOption(input.workspaceDelay) && !input.matchesKeyword && input.hasAiAgent;
const resolveAutomatedResponseTiming = (workspace) => {
	const configuredDelaySeconds = workspace?.smartResponseDelaySeconds;
	if (isSmartResponseDelayOption(configuredDelaySeconds)) return {
		delaySeconds: configuredDelaySeconds,
		ttlSeconds: configuredDelaySeconds
	};
	return {
		delaySeconds: env.AUTOMATED_RESPONSE_DELAY_SECONDS,
		ttlSeconds: env.AUTOMATED_RESPONSE_TTL_SECONDS
	};
};

//#endregion
//#region ../../packages/automated-response/src/enqueue-flow-action.ts
const flowActionJobConfigs = {
	postback: {
		jobAction: IntegrationJobAction.runFlowPostback,
		createJob: (data) => ({
			type: IntegrationJobAction.runFlowPostback,
			data
		}),
		isDebounceEligible: (data) => !data.payload?.waFlowResponse
	},
	quickReply: {
		jobAction: IntegrationJobAction.runFlowQuickReply,
		createJob: (data) => ({
			type: IntegrationJobAction.runFlowQuickReply,
			data
		}),
		isDebounceEligible: () => true
	}
};
const addFlowActionJob = async (props) => {
	try {
		if (!props.debounceEligible) {
			await integrationQueue.add(props.jobAction, props.job);
			return;
		}
		const timing = resolveAutomatedResponseTiming(null);
		await integrationQueue.add(props.jobAction, props.job, {
			deduplication: {
				id: getFlowActionKey(props.data),
				ttl: timing.ttlSeconds * 1e3,
				extend: true,
				replace: true
			},
			delay: timing.delaySeconds * 1e3
		});
	} catch (error) {
		logger.error(error, "Unable to trigger flow action");
	}
};
const enqueueFlowAction = async (input) => {
	switch (input.kind) {
		case "postback":
			await addFlowActionJob({
				jobAction: flowActionJobConfigs.postback.jobAction,
				job: flowActionJobConfigs.postback.createJob(input.data),
				data: input.data,
				debounceEligible: flowActionJobConfigs.postback.isDebounceEligible(input.data)
			});
			return;
		case "quickReply":
			await addFlowActionJob({
				jobAction: flowActionJobConfigs.quickReply.jobAction,
				job: flowActionJobConfigs.quickReply.createJob(input.data),
				data: input.data,
				debounceEligible: flowActionJobConfigs.quickReply.isDebounceEligible(input.data)
			});
			return;
		default: return input;
	}
};

//#endregion
//#region ../../packages/automated-response/src/enqueue-handoff-reentry.ts
/**
* Classifies an explicit request to return from human handoff to the bot.
* This intentionally bypasses the normal automated-response debounce: it is
* a state-transition decision, keyed idempotently by the inbound message.
*/
async function enqueueHandoffReentry(props) {
	try {
		await aiAgentQueue.add(AIJobAction.processHandoffReentry, {
			type: AIJobAction.processHandoffReentry,
			data: {
				conversationId: props.conversationId,
				contactInboxId: props.contactInboxId,
				messageId: props.messageId
			}
		}, {
			jobId: `handoff-reentry-${props.messageId}`,
			deduplication: {
				id: `handoff-reentry-${props.messageId}`,
				ttl: 300 * 1e3,
				extend: true,
				replace: true
			}
		});
	} catch (error) {
		logger.error({
			err: normalizeError(error),
			workspaceId: props.workspaceId,
			conversationId: props.conversationId,
			messageId: props.messageId
		}, "Unable to trigger handoff re-entry classifier");
	}
}

//#endregion
//#region ../../packages/automated-response/src/keyword-match.ts
const keywordMatchModeByAutomatedResponseType = {
	inbound: "contains",
	outbound: "exact"
};
const keywordMatchesText = (keywords, lowerCaseText, mode = "contains") => {
	const trimmedText = lowerCaseText.trim();
	return keywords.map((keyword) => keyword.trim().toLowerCase()).filter((keyword) => keyword.length > 0).some((keyword) => mode === "exact" ? trimmedText === keyword : lowerCaseText.includes(keyword));
};
const matchesAnyKeywordRule = (text, rules) => {
	const lowerCaseText = text.toLowerCase();
	return rules.some((rule) => keywordMatchesText(rule.keywords, lowerCaseText));
};

//#endregion
//#region ../../packages/automated-response/src/utils.ts
const getAutomatedResponseCachedKey = (workspaceId) => `workspaces:${workspaceId}:automated-responses:all`;
const automatedResponseService$1 = {
	getCachedKey: getAutomatedResponseCachedKey,
	getAll: (workspaceId) => withCache(getAutomatedResponseCachedKey(workspaceId), () => db.query.automatedResponseModel.findMany({
		where: {
			workspaceId,
			status: true
		},
		orderBy: { createdAt: "asc" }
	}), { ttl: 1440 * 60 }),
	invalidateCache: async (workspaceId) => {
		await invalidateCacheKeys(getAutomatedResponseCachedKey(workspaceId));
	}
};

//#endregion
//#region ../../packages/automated-response/src/enqueue-message.ts
const enqueueMessage = async (props) => {
	const key = getKey(props);
	let timing = resolveAutomatedResponseTiming(null);
	try {
		const workspace = await workspaceService.findById({ id: props.workspaceId });
		const workspaceDelay = workspace?.smartResponseDelaySeconds;
		if (isSmartResponseDelayOption(workspaceDelay)) {
			const [allAutomatedResponses, aiAgent] = await Promise.all([props.messageText ? automatedResponseService$1.getAll(props.workspaceId) : Promise.resolve([]), aiAgentService.findDefault(props.workspaceId)]);
			const keywordRules = allAutomatedResponses.filter((rule) => rule.type === "inbound");
			const matchesKeyword = props.messageText ? matchesAnyKeywordRule(props.messageText, keywordRules) : false;
			timing = resolveAutomatedResponseTiming(isSmartDelayEligible({
				hasAiAgent: Boolean(aiAgent),
				matchesKeyword,
				workspaceDelay
			}) ? workspace : null);
		} else timing = resolveAutomatedResponseTiming(workspace);
	} catch (error) {
		logger.warn(error, "Smart delay lookup failed; using default timing");
	}
	try {
		await Promise.all([aiAgentQueue.add(AIJobAction.processAutomatedResponse, {
			type: AIJobAction.processAutomatedResponse,
			data: {
				conversationId: props.conversationId,
				contactInboxId: props.contactInboxId,
				messageId: props.messageId
			}
		}, {
			deduplication: {
				id: key,
				ttl: timing.ttlSeconds * 1e3,
				extend: true,
				replace: true
			},
			delay: timing.delaySeconds * 1e3,
			jobId: `automated-response-${props.messageId}`
		}), simpleQueue.enqueue(key, props.messageId, timing.ttlSeconds * 5e3)]);
	} catch (error) {
		logger.error(error, "Unable to trigger automated response");
	}
};

//#endregion
//#region ../../packages/automated-response/src/dispatch-reply.ts
const dispatchAutomatedResponseReply = async (props) => {
	const { conversation, contactInbox, messageId, text, rules, triggerType } = props;
	const lowerCaseText = text.toLowerCase();
	for (const rule of rules) {
		if (!keywordMatchesText(rule.keywords, lowerCaseText, keywordMatchModeByAutomatedResponseType[rule.type])) continue;
		if (rule.type === "inbound" && adsConversionService.isEligibleChannel(contactInbox.channel)) await adsConversionService.enqueueKeywordMatchedEvaluation({
			workspaceId: conversation.workspaceId,
			channel: contactInbox.channel,
			inboxId: contactInbox.inboxId,
			contactInboxId: contactInbox.id,
			automatedResponseId: rule.id,
			messageId
		});
		if (rule.flowId) {
			const flow = await db.query.flowModel.findFirst({ where: {
				id: rule.flowId,
				currentVersionId: { isNotNull: true }
			} });
			if (flow) {
				await integrationQueue.add(IntegrationJobAction.sendFlow, {
					type: IntegrationJobAction.sendFlow,
					data: {
						conversationId: conversation.id,
						contactInboxId: contactInbox.id,
						flowId: flow.id,
						trackingContext: {
							aiProvider: "none",
							messageId,
							conversationId: conversation.id,
							responseType: trackingResponseTypes.enum.automated_response,
							startTime: Date.now(),
							triggerType,
							workspaceId: conversation.workspaceId
						},
						origin: webhookChannelOrigin()
					}
				});
				return true;
			}
		} else if (rule.text) {
			const variables = await contactVariableService.getAll({
				contactId: conversation.contactId,
				contactInbox,
				conversation
			});
			const stepMessage = await contactVariableService.replaceAll({
				text: applySpintax(rule.text),
				variables
			});
			await chatQueue.add(ChatJobAction.sendChatMessage, {
				type: ChatJobAction.sendChatMessage,
				data: {
					conversation,
					text: stepMessage,
					trackingContext: {
						aiProvider: "none",
						conversationId: conversation.id,
						messageId,
						responseType: trackingResponseTypes.enum.automated_response,
						startTime: Date.now(),
						triggerType,
						workspaceId: conversation.workspaceId
					}
				}
			});
			return true;
		}
	}
	return false;
};

//#endregion
//#region ../../packages/automated-response/src/process-messages.ts
const processPendingMessages = async (props) => {
	const result = await getMessagesFromStoreAndProcess(props);
	await simpleQueue.clear(getKey({
		conversationId: props.conversation.id,
		contactInboxId: props.contactInbox.id
	}));
	return result;
};
const getMessagesFromStoreAndProcess = async (props) => {
	const key = getKey({
		conversationId: props.conversation.id,
		contactInboxId: props.contactInbox.id
	});
	const messageIds = await simpleQueue.getAll(key);
	if (messageIds.length === 0) {
		logger.debug(props, "Automated response queue is empty");
		return false;
	}
	const messages = await (await createMessageRepository()).findManyByIds(messageIds, props.contactInbox.id, getSafeSinceTime(props.contactInbox.lastMessageAt, 365 * 24 * 60 * 60 * 1e3), props.conversation.workspaceId).then((data) => data.filter((v) => Boolean(v.text)));
	if (messages.length === 0) {
		logger.debug(props, "No message to process");
		return false;
	}
	return replyByAutomatedResponse({
		conversation: props.conversation,
		contactInbox: props.contactInbox,
		messages
	});
};
const replyByAutomatedResponse = async (props) => {
	const { conversation, contactInbox, messages } = props;
	const inboundAutomatedResponses = (await automatedResponseService$1.getAll(conversation.workspaceId)).filter((automatedResponse) => automatedResponse.type === "inbound");
	for (const message of messages) {
		if (!message.text) continue;
		if (await dispatchAutomatedResponseReply({
			conversation,
			contactInbox,
			messageId: message.id,
			text: message.text,
			rules: inboundAutomatedResponses,
			triggerType: "contact_message_in"
		})) return true;
	}
	return false;
};

//#endregion
//#region ../../packages/automated-response/src/process-outbound-message.ts
const replyByOutboundAutomatedResponse = async (props) => {
	const { conversation, contactInbox, message } = props;
	if (!message.text) return false;
	const outboundAutomatedResponses = (await automatedResponseService$1.getAll(conversation.workspaceId)).filter((automatedResponse) => automatedResponse.type === "outbound");
	return dispatchAutomatedResponseReply({
		conversation,
		contactInbox,
		messageId: message.id,
		text: message.text,
		rules: outboundAutomatedResponses,
		triggerType: "agent_message_out"
	});
};

//#endregion
//#region ../../packages/automated-response/src/index.ts
const automatedResponseService = {
	...automatedResponseService$1,
	enqueue: enqueueMessage,
	enqueueFlowAction,
	enqueueHandoffReentry,
	process: processPendingMessages
};

//#endregion
//#region src/lib/comment-automation-anchor.ts
/**
* The anchor on an outgoing message, or `null` for any message that is not a
* comment-automation reply — which is the overwhelming majority of sends, so
* this stays a cheap shape check rather than a schema parse.
*/
function readCommentAutomationAnchor(contentAttributes) {
	const anchor = contentAttributes?.commentAutomation;
	const commentId = contentAttributes?.replyToCommentId;
	if (!anchor || typeof anchor !== "object" || typeof commentId !== "string") return null;
	const { automationId, replyChannel } = anchor;
	if (typeof automationId !== "string" || automationId === "") return null;
	if (replyChannel !== "public" && replyChannel !== "private") return null;
	return {
		automationId,
		replyChannel,
		commentId
	};
}
/**
* Marks the event a comment-automation dispatch opened as delivered, once the
* channel has accepted the send.
*
* The mirror image of {@link settleCommentAutomationFailure} and swallows its
* own failures for the same reason: this runs on the success path of a send the
* customer has already received, and analytics bookkeeping must never turn a
* delivered reply into a job failure.
*/
async function settleCommentAutomationDelivered(props) {
	const anchor = readCommentAutomationAnchor(props.contentAttributes);
	if (!anchor) return;
	try {
		await commentAutomationAnalyticsService.markDelivered({
			automationId: anchor.automationId,
			commentId: anchor.commentId,
			replyChannel: anchor.replyChannel,
			occurredAt: props.occurredAt ?? /* @__PURE__ */ new Date()
		});
	} catch (err) {
		logger$1.error({
			err,
			automationId: anchor.automationId,
			commentId: anchor.commentId,
			replyChannel: anchor.replyChannel
		}, "Failed to settle a comment automation event after a successful send");
	}
}
/**
* Flips the optimistic `sent` event a comment-automation dispatch opened to
* `failed`, once the channel send has terminally failed.
*
* Only call this on the final BullMQ attempt: an intermediate failure is about
* to be retried, and marking it `failed` would put a row in Error Logs for a
* reply that ends up being delivered. `replyText` is deliberately not passed —
* `settleEvent` is a partial update, so the text the send was carrying survives
* and the Error Logs row can show what the customer never received.
*
* Swallows its own failures: this runs inside the send handler's catch block,
* which still has to rethrow so BullMQ records the job failure. Bookkeeping
* must never be able to replace the real error.
*/
async function settleCommentAutomationFailure(props) {
	const anchor = readCommentAutomationAnchor(props.contentAttributes);
	if (!anchor) return;
	try {
		await commentAutomationAnalyticsService.settleEvent({
			automationId: anchor.automationId,
			commentId: anchor.commentId,
			replyChannel: anchor.replyChannel,
			status: "failed",
			errorDetail: props.errorDetail
		});
	} catch (err) {
		logger$1.error({
			err,
			automationId: anchor.automationId,
			commentId: anchor.commentId,
			replyChannel: anchor.replyChannel
		}, "Failed to settle a comment automation event after a send failure");
	}
}

//#endregion
//#region src/chat/utils/retry.ts
const NO_QUEUE_RETRY_CHANNELS = /* @__PURE__ */ new Set([channelTypes.enum.messenger, channelTypes.enum.instagram]);
const AMBIGUOUS_OUTCOME_CATEGORIES = /* @__PURE__ */ new Set([ChannelErrorCategory.NETWORK_ERROR]);
function shouldSuppressRetryableChannelError(error, channel) {
	if (!(error instanceof ChannelError)) return false;
	if (!error.isRetryable) return true;
	return NO_QUEUE_RETRY_CHANNELS.has(channel) && AMBIGUOUS_OUTCOME_CATEGORIES.has(error.category);
}
/**
* The `willRetry` to stamp on the `message:failed` this failure is about to
* emit — whether another `message:failed` for the *same* send is still to come.
* The error-log listener records a send on its last emission only, so getting
* this wrong either loses the failure or writes it twice.
*
* `willRetryOnThrow` is the caller's promise that rethrowing produces another
* emission: a BullMQ attempt still in hand, or a wrapping caller that catches
* and re-emits (`sendFlowStep`). Rethrowing is the condition — a suppressed
* error is swallowed instead, so nothing downstream ever sees it, and a
* Messenger `NETWORK_ERROR` takes that path on its very first attempt.
*/
function willSendRetry(props) {
	if (!props.willRetryOnThrow) return false;
	return !shouldSuppressRetryableChannelError(props.error, props.channel);
}

//#endregion
//#region src/chat/handlers/whatsapp-call-permission-grant.ts
/**
* Meta error 138017 — a call_permission_request send is rejected because the
* consumer already granted a permanent call permission. A success in disguise,
* not a real send failure.
* Reconciled in the chat worker because messageService.createOutgoing only
* enqueues the send; the worker is the only layer that sees Meta's answer.
*/
const PERMANENT_PERMISSION_ALREADY_EXISTS_CODE = 138017;
const isPermanentPermissionAlreadyGranted = (error) => error instanceof ChannelError && Number(error.code) === PERMANENT_PERMISSION_ALREADY_EXISTS_CODE;
/**
* On a 138017 for a call_permission_request, records the permanent grant
* and refreshes open threads' call control (there is no
* call_permission_reply message to trigger that). Returning true doesn't
* hide the send error shown to the caller; it only stops a retry from
* re-POSTing a request Meta already answered permanently.
*/
async function reconcileCallPermissionAlreadyGranted(context) {
	if (!(getWhatsappCallPermissionRequest(context.contentAttributes) && isPermanentPermissionAlreadyGranted(context.error))) return false;
	await whatsappCallPermissionService.recordPermanentGrant({
		workspaceId: context.conversation.workspaceId,
		contactInboxId: context.contactInbox.id,
		grantedAt: /* @__PURE__ */ new Date()
	});
	await broadcastToWorkspaceParty(context.conversation.workspaceId, {
		eventType: RealtimeEventType.whatsappCallPermissionUpdated,
		data: { conversationId: context.conversation.id }
	});
	logger$1.info({ contactInboxId: context.contactInbox.id }, "WhatsApp call permission already granted; recorded permanent grant");
	return true;
}

//#endregion
//#region src/chat/handlers/channel-send-error-reconcilers.ts
const channelSendErrorReconcilers = { [channelTypes.enum.whatsapp]: reconcileCallPermissionAlreadyGranted };
async function reconcileChannelSendError(context) {
	const reconcile = channelSendErrorReconcilers[context.contactInbox.channel];
	return reconcile ? await reconcile(context) : false;
}

//#endregion
//#region src/chat/handlers/send-message.ts
const isDirectMessage = (message) => message.type !== "comment" || message.contentAttributes?.isPrivateReply === true;
const isDeliveredDirectMessage = ({ message, result }) => result.sentCount > 0 && isDirectMessage(message);
const markConversationReadAfterDelivery = async (props) => {
	try {
		await conversationService.markReadByOutbound(props);
	} catch (err) {
		logger$1.warn({
			err,
			...props
		}, "markReadByOutbound after a delivered send failed");
	}
};
async function sendMessageToChannel(data, attemptsMade = 0, willRetryOnThrow = false) {
	const { conversation, contactInbox, message, quickReplies, metadata, isBulkBroadcast, sendFrom } = data;
	const isBulkOutbound = isBulkOutboundMetadata(metadata, isBulkBroadcast) || isBulkOutboundMetadata(message.contentAttributes?.metadata, isBulkBroadcast);
	try {
		const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
			workspaceId: conversation.workspaceId,
			contactInbox
		});
		const isComment = message.type === "comment";
		let handlerMessage = message;
		if (isComment && message.parentId && message.parentCreatedAt) {
			const parentMsg = await (await createMessageRepository()).findById({
				id: message.parentId,
				createdAt: new Date(message.parentCreatedAt),
				workspaceId: conversation.workspaceId
			});
			handlerMessage = {
				...message,
				contentAttributes: {
					...message.contentAttributes,
					replyToCommentId: parentMsg?.sourceId ?? message.contentAttributes?.replyToCommentId ?? null,
					postId: (typeof parentMsg?.contentAttributes?.postId === "string" ? parentMsg.contentAttributes.postId : void 0) ?? message.contentAttributes?.postId ?? null
				}
			};
		}
		const handlerData = {
			ctx,
			data: {
				contact: {
					...contactInbox,
					sourceConversationId: resolveChannelConversationId(conversation)
				},
				message: handlerMessage,
				quickReplies: isComment ? void 0 : quickReplies,
				metadata,
				sendFrom
			}
		};
		const isPrivateReply = isComment && handlerMessage.contentAttributes?.isPrivateReply === true;
		let result;
		if (isPrivateReply) result = await integration.runChannelHandler("comment", "sendPrivateReply", handlerData);
		else if (isComment) result = await integration.runChannelHandler("comment", "sendComment", handlerData);
		else result = await guardedAutomationSend(db.$client, data, () => integration.runChannelHandler("message", "sendMessage", handlerData));
		if (isComment) {
			const replyId = result.messageIds[0];
			if (message.parentId && replyId && message.id) try {
				await (await createMessageRepository()).updateSourceId(message.id, replyId, conversation.workspaceId, new Date(message.createdAt));
				publishToWorkspaceParty(conversation.workspaceId, {
					eventType: RealtimeEventType.messageIdAssigned,
					data: {
						messageId: message.id,
						commentId: replyId
					}
				});
				if (attemptsMade > 0) await clearMessageSendError(message.id, message.clientId, conversation.workspaceId, new Date(message.createdAt), isBulkOutbound);
			} catch (err) {
				logger$1.error(err, "Failed to persist comment reply sourceId after a successful send");
			}
		} else {
			await updateMessageSourceId(message.id, conversation.workspaceId, new Date(message.createdAt), result);
			if (attemptsMade > 0) await clearMessageSendError(message.id, message.clientId, conversation.workspaceId, new Date(message.createdAt), isBulkOutbound);
		}
		await contactInboxService.recordOutboundMessageSent({
			contactInboxId: contactInbox.id,
			contactId: contactInbox.contactId,
			workspaceId: conversation.workspaceId,
			at: message.createdAt ?? /* @__PURE__ */ new Date()
		});
		if (isDeliveredDirectMessage({
			message,
			result
		})) await markConversationReadAfterDelivery({
			workspaceId: conversation.workspaceId,
			conversationId: conversation.id,
			inboxId: contactInbox.inboxId,
			readAt: new Date(message.createdAt),
			silent: isBulkOutbound
		});
		await settleCommentAutomationDelivered({ contentAttributes: message?.contentAttributes });
		if (!isComment) try {
			await contactService.unblockIfBlocked({
				workspaceId: conversation.workspaceId,
				id: conversation.contactId
			});
		} catch (error) {
			logger$1.warn(error, "Auto-unblock on successful send failed");
		}
		if (message.senderType === "bot") await emitBotMessageSentEvents({
			workspaceId: conversation.workspaceId,
			contactInbox,
			result,
			trigger: {
				triggerHandler: "sendMessageToChannel",
				triggerType: "message_bot_sent_channel"
			}
		});
		return result;
	 } catch (error) {
        if (error?.code === "AUTOMATION_PAUSED_OR_STALE") {
            await recordMessageSendError(message?.id, message?.clientId, conversation.workspaceId,
                message?.createdAt ? new Date(message.createdAt) : undefined,
                "Respuesta automática cancelada: el asesor tiene el control o cambió la revisión.", isBulkOutbound);
            return { messageIds: [], sentCount: 0 };
        }
		const isReconciledSendError = await reconcileChannelSendError({
			error,
			conversation,
			contactInbox,
			contentAttributes: message.contentAttributes
		});
		logger$1.error(error, "An error occurred while sending the message");
		const errorData = await parseSdkError(error);
		const willRetry = willSendRetry({
			error,
			channel: contactInbox.channel,
			willRetryOnThrow
		});
		await emit(messageEventTypeSchema.enum["message:failed"], {
			context: {
				workspaceId: conversation.workspaceId,
				contactId: conversation.contactId,
				conversationId: conversation.id,
				channel: contactInbox.channel,
				contactInboxId: contactInbox.id,
				sourceId: contactInbox.sourceId
			},
			action: { messageId: message?.id ?? "" },
			errorData,
			errorStack: resolveStackFrames(error),
			occurredAt: /* @__PURE__ */ new Date(),
			metadata,
			willRetry
		});
		await recordMessageSendError(message?.id, message?.clientId, conversation.workspaceId, message?.createdAt ? new Date(message.createdAt) : void 0, errorData.message, isBulkOutbound);
		if (!willRetry) await settleCommentAutomationFailure({
			contentAttributes: message?.contentAttributes,
			errorDetail: errorData.message
		});
		if (isReconciledSendError || shouldSuppressRetryableChannelError(error, contactInbox.channel)) return {
			messageIds: [],
			sentCount: 0
		};
		throw error;
	}
}
async function deleteMessageFromChannel(data) {
	const { conversation, contactInbox, message } = data;
	const found = await (await createMessageRepository()).findById({
		id: message.id,
		createdAt: new Date(message.createdAt),
		workspaceId: conversation.workspaceId
	});
	if (!found) {
		logger$1.warn({ messageId: message.id }, "deleteMessageFromChannel: message not found in shard");
		return;
	}
	if (found.type !== "comment" || !found.sourceId) {
		logger$1.warn({
			messageId: message.id,
			type: found.type
		}, "deleteMessageFromChannel: message is not a comment or has no sourceId, skipping");
		return;
	}
	const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
		workspaceId: conversation.workspaceId,
		contactInbox
	});
	await integration.runChannelHandler("comment", "deleteComment", {
		ctx,
		data: { commentId: found.sourceId }
	});
}
async function editMessageFromChannel(data) {
	const { conversation, contactInbox, message, newText, newAttachmentUrl } = data;
	const found = await (await createMessageRepository()).findById({
		id: message.id,
		createdAt: new Date(message.createdAt),
		workspaceId: conversation.workspaceId
	});
	if (!found) {
		logger$1.warn({ messageId: message.id }, "editMessageFromChannel: message not found in shard");
		return;
	}
	if (found.type !== "comment" || !found.sourceId) {
		logger$1.warn({
			messageId: message.id,
			type: found.type
		}, "editMessageFromChannel: message is not a comment or has no sourceId, skipping");
		return;
	}
	const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
		workspaceId: conversation.workspaceId,
		contactInbox
	});
	await integration.runChannelHandler("comment", "editComment", {
		ctx,
		data: {
			commentId: found.sourceId,
			newText,
			newAttachmentUrl
		}
	});
}
async function changeMessageStateOnChannel(data) {
	const { conversation, contactInbox, message, liked, hidden } = data;
	const repository = await createMessageRepository();
	const found = await repository.findById({
		id: message.id,
		createdAt: new Date(message.createdAt),
		workspaceId: conversation.workspaceId
	});
	if (!found) {
		logger$1.warn({ messageId: message.id }, "changeMessageStateOnChannel: message not found in shard");
		return;
	}
	if (found.type !== "comment" || !found.sourceId) {
		logger$1.warn({
			messageId: message.id,
			type: found.type
		}, "changeMessageStateOnChannel: message is not a comment or has no sourceId, skipping");
		return;
	}
	const current = found.attributes ?? {};
	const newAttributes = {
		liked: liked === void 0 ? current.liked ?? false : liked,
		hidden: hidden === void 0 ? current.hidden ?? false : hidden
	};
	await repository.updateMessageAttributes(message.id, conversation.workspaceId, newAttributes, found.createdAt);
	const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
		workspaceId: conversation.workspaceId,
		contactInbox
	});
	const calls = [];
	if (liked !== void 0) calls.push(integration.runChannelHandler("comment", "likeComment", {
		ctx,
		data: {
			commentId: found.sourceId,
			liked
		}
	}));
	if (hidden !== void 0) calls.push(integration.runChannelHandler("comment", "hideComment", {
		ctx,
		data: {
			commentId: found.sourceId,
			hidden,
			postId: typeof found.contentAttributes?.postId === "string" ? found.contentAttributes.postId : void 0
		}
	}));
	await Promise.all(calls);
}
/**
* WhatsApp has no standalone typing/read API: both the typing indicator and
* the "Seen" receipt ride on marking a real inbound message read, so both
* callers (this file's `sendTypingToChannel` and the Mark Read step handler)
* need that message's wamid. Other channels don't anchor on a message id.
*/
async function resolveWhatsappMessageSourceId(props) {
	const { conversation, contactInbox } = props;
	return contactInbox.channel === channelTypes.enum.whatsapp ? await conversationService.findLastIncomingMessageSourceId({
		conversation,
		contactInboxId: contactInbox.id
	}) : void 0;
}
async function sendTypingToChannel(data) {
	const { conversation, contactInbox, typing, seconds } = data;
	if (!allIntegrations[contactInbox.channel]) {
		logger$1.debug(`No integration registered for typing on channel: ${contactInbox.channel}`);
		return;
	}
	const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
		workspaceId: conversation.workspaceId,
		contactInbox
	});
	const messageSourceId = await resolveWhatsappMessageSourceId({
		conversation,
		contactInbox
	});
	await integration.runChannelHandler("conversation", "sendTyping", {
		ctx,
		data: {
			contact: contactInbox,
			typing,
			seconds,
			messageSourceId
		}
	});
}
const MAX_SEND_ERROR_LENGTH = 500;
async function recordMessageSendError(messageId, clientId, workspaceId, createdAt, errorMessage, silent = false) {
	try {
		if (!(messageId && createdAt)) return;
		const truncatedError = errorMessage.slice(0, MAX_SEND_ERROR_LENGTH);
		await (await createMessageRepository()).updateSendError(messageId, truncatedError, workspaceId, createdAt);
		if (!silent) publishToWorkspaceParty(workspaceId, {
			eventType: RealtimeEventType.messageFailed,
			data: {
				messageId,
				clientId,
				error: truncatedError
			}
		});
	} catch (err) {
		logger$1.error(err, "Failed to persist message sendError");
	}
}
async function clearMessageSendError(messageId, clientId, workspaceId, createdAt, silent = false) {
	try {
		if (!(messageId && createdAt)) return;
		await (await createMessageRepository()).updateSendError(messageId, null, workspaceId, createdAt);
		if (!silent) publishToWorkspaceParty(workspaceId, {
			eventType: RealtimeEventType.messageFailed,
			data: {
				messageId,
				clientId,
				error: null
			}
		});
	} catch (err) {
		logger$1.error(err, "Failed to clear message sendError after a retry succeeded");
	}
}
async function updateMessageSourceId(messageId, workspaceId, createdAt, result) {
	try {
		const firstMessageId = result?.messageIds?.[0];
		if (messageId && firstMessageId && createdAt) await (await createMessageRepository()).updateSourceId(messageId, firstMessageId, workspaceId, createdAt);
	} catch (err) {
		logger$1.error(err, "Failed to update message sourceId with provider id");
	}
}
/**
* Fires after the channel has already accepted the send — a rejection here
* must never propagate into the caller's catch block, or a delivered message
* gets recorded as failed and BullMQ redelivers it, sending it twice.
*/
async function emitBotMessageSentEvents(input) {
	const { workspaceId, contactInbox, result, trigger } = input;
	const { sentCount, messageIds } = result;
	try {
		await Promise.all(Array.from({ length: sentCount }, (_, index) => emit("analytics:dashboard", {
			eventType: "message:bot_sent",
			workspaceId,
			contactId: contactInbox.contactId,
			senderType: "bot",
			occurredAt: /* @__PURE__ */ new Date(),
			source: contactInbox.source,
			sourceId: contactInbox.sourceId,
			channel: contactInbox.channel,
			metadata: {
				triggerContext: {
					triggerSource: "worker",
					triggerHandler: trigger.triggerHandler,
					triggerType: trigger.triggerType
				},
				...messageIds[index] ? { sentPayload: {
					index,
					count: sentCount,
					providerMessageId: messageIds[index]
				} } : {}
			}
		})));
	} catch (err) {
		logger$1.error({
			err,
			workspaceId,
			contactId: contactInbox.contactId,
			sentCount
		}, "Failed to emit bot-sent analytics after a successful send");
	}
}
async function sendFlowStepToChannel({ conversation, contactInbox, flowId, flowVersionId, step, quickReplies, metadata, richResponse, messageId, messageCreatedAt, sendFrom, commentAnchor, botSentAnalytics }) {
	const { integration, ctx } = await resolveIntegrationContextFromContactInbox({
		workspaceId: conversation.workspaceId,
		contactInbox
	});
	let resolvedStep = step;
	if (step.stepType === stepTypes.enum.whatsappFlow && step.flow.id && !step.flow.sourceId) {
		const [row] = await db.select({ sourceId: whatsappFlowModel.sourceId }).from(whatsappFlowModel).where(eq(whatsappFlowModel.id, step.flow.id)).limit(1);
		if (row?.sourceId) resolvedStep = {
			...step,
			flow: {
				...step.flow,
				sourceId: row.sourceId
			}
		};
	}
	const result = await integration.runChannelHandler("message", "sendFlowStep", {
		ctx,
		data: {
			contact: {
				...contactInbox,
				sourceConversationId: resolveChannelConversationId(conversation)
			},
			flowId,
			flowVersionId,
			step: resolvedStep,
			quickReplies,
			metadata,
			richResponse,
			sendFrom,
			commentAnchor
		}
	});
	await updateMessageSourceId(messageId, conversation.workspaceId, messageCreatedAt, result);
	await contactInboxService.recordOutboundMessageSent({
		contactInboxId: contactInbox.id,
		contactId: contactInbox.contactId,
		workspaceId: conversation.workspaceId,
		at: /* @__PURE__ */ new Date()
	});
	await emitBotMessageSentEvents({
		workspaceId: conversation.workspaceId,
		contactInbox,
		result,
		trigger: botSentAnalytics
	});
	return result;
}

//#endregion
export { replyByOutboundAutomatedResponse as _, isDeliveredDirectMessage as a, resolveWhatsappMessageSourceId as c, sendTypingToChannel as d, shouldSuppressRetryableChannelError as f, automatedResponseService as g, settleCommentAutomationFailure as h, emitBotMessageSentEvents as i, sendFlowStepToChannel as l, settleCommentAutomationDelivered as m, deleteMessageFromChannel as n, markConversationReadAfterDelivery as o, willSendRetry as p, editMessageFromChannel as r, recordMessageSendError as s, changeMessageStateOnChannel as t, sendMessageToChannel as u };
//# sourceMappingURL=send-message-ZbKcjMfK.mjs.map