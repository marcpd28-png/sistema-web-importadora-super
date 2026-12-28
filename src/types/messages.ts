import {
  Channel,
  ChatContact,
  ChatMessage as PrismaChatMessage,
  Conversation as PrismaConversation,
  ConversationState,
  MessageSender,
  MessageType,
} from "@prisma/client";

export type { Channel, ConversationState, MessageSender, MessageType, ChatContact };

export type ProductContext = {
  id: string;
  name: string;
  code: string;
  price: number;
  stock: number;
  color?: string;
  imageUrl?: string;
  url: string;
};

// UI extensions of Prisma models
export type ChatMessage = PrismaChatMessage & {caseProduct?:string;orderLabel?:string;canEditOrderQuote?:boolean};

export type ConversationLastMessage = Pick<
  PrismaChatMessage,
  "id" | "content" | "createdAt" | "direction" | "messageType" | "senderType"
>;

export type Conversation = PrismaConversation & {
  brief?:import("@/lib/sales-brief").SalesBrief;
  whatsappLastInboundAt?: Date | string | null;
  contact: ChatContact;
  assignedUser?: { id: string; name: string; email?: string } | null;
  lastMessage?: ConversationLastMessage | null;
  productContext?: ProductContext;
};
