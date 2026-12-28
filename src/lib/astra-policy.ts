import { optionKeys } from "./astra-options";
import { z } from "zod";

export const channels = ["MESSENGER", "WHATSAPP", "WEB"] as const;
export type AstraChannel = typeof channels[number];
export const channelNames = { MESSENGER: "Messenger", WHATSAPP: "WhatsApp", WEB: "Chat web" };

export function words(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const answer = z.string().trim().max(280).refine(v =>
  !/(?:https?:|www\.|[\w-]+\.[a-z]{2,}\b|s\s*\/|\bpen\b|\bsoles\b|\$|\b(?:pago|pedido|reembolso|devolucion|deposito|transferencia)\s+(?:recibid|confirmad|aprobad|realizad|procesad))/i.test(v),
  "Usa texto sin enlaces, importes ni confirmaciones de transacciones.");
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{
  const d=new Date(v+"T00:00:00Z");
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;
},"Revisa la fecha.");
export const behaviorSchema=z.object({
  wholesale:z.enum(["classic","quantity","code"]),
  carton:z.enum(["classic","short","formal"]),
  destination:z.enum(["classic","district","agency"]),
  contents:z.enum(["classic","only"]),
  detail:z.boolean(),
  cartLimit:z.union([z.literal(2),z.literal(3)]),
  coaching:z.boolean(),
  alternatives:z.enum(["offer","ask"]),
  followup:z.enum(["standard","requested","off"]),
  minutes:z.union([z.literal(10),z.literal(20),z.literal(30),z.literal(60)]),
  attachReminder:z.boolean(),
  clarification:z.enum(["standard","photo","usage","review"]),
}).strict();
export type Behavior=z.infer<typeof behaviorSchema>;
export const baseBehavior:Behavior={wholesale:"classic",carton:"classic",destination:"classic",contents:"classic",detail:true,cartLimit:3,coaching:true,alternatives:"offer",followup:"standard",minutes:10,attachReminder:true,clarification:"standard"};
export const trainingSchema=z.object({
  behavior:behaviorSchema.optional(),
  options:z.array(z.enum(optionKeys)).max(optionKeys.length).refine(a=>new Set(a).size===a.length).optional(),
  closing:z.enum(["auto","quantity","interest"]),
  objection:z.enum(["auto","compare","budget","published"]),
  campaigns:z.array(z.object({
    name:z.string().trim().min(1).max(60),start:date,end:date,enabled:z.boolean(),
    codes:z.array(z.string().trim().min(1).max(64).regex(/^[\p{L}\d()_. /-]+$/u)).min(1).max(30),
  }).strict().refine(c=>c.start<=c.end,"El fin de campaña debe ser igual o posterior al inicio.")).max(10),
}).strict();
export type Training=z.infer<typeof trainingSchema>;
export const initialTraining:Training={closing:"auto",objection:"auto",campaigns:[]};
export const policySchema = z.object({
  training:trainingSchema.optional(),
  enabled: z.boolean(),
  interpretNames: z.boolean().default(true),
  images: z.boolean().default(true),
  multipleViews: z.boolean().optional(),
  voice: z.boolean().default(true),
  matchPhoto: z.boolean().default(true),
  allProductPhotos: z.boolean().default(true),
  history: z.number().int().min(0).max(12),
  products: z.number().int().min(1).max(5),
  photos: z.number().int().min(0).max(3),
  catalog: z.enum(["ask", "portal", "advisor"]),
  tone: z.enum(["natural", "formal", "direct"]),
  emoji: z.boolean(),
  corrections: z.boolean(),
  greeting: answer,
  shipping: answer,
  location: answer,
  rules: z.array(z.object({
    automatic:z.enum(["product","budget","usage","units"]).optional(),
    phrase: z.string().trim().min(2).max(80).refine(s => words(s).length >= 2, "Escribe una frase válida."),
    reply: answer.refine(s => !!s.length, "Falta el borrador de una regla."),
  }).strict()).max(20),
}).strict().refine(p => p.photos <= p.products, "No puedes mostrar más fotos que productos.")
  .refine(p => new Set(p.rules.map(r => words(r.phrase))).size === p.rules.length,
  "Hay dos reglas con la misma frase.");
export type Policy = z.infer<typeof policySchema>;
export const defaults: Policy = {
  enabled: true, interpretNames: true, images: true, voice: true, matchPhoto: true, allProductPhotos: true, history: 12, products: 3, photos: 0, catalog: "ask", tone: "natural",
  emoji: false, corrections: true, greeting: "", shipping: "", location: "", rules: [],
};
export type Revision = { revision: number; config: Policy; date: string | null };
export type StudioData = {
  versions: Record<AstraChannel, Revision[]>;
  source: {
    model: string; effort: string; tokens: number; timeout: number; available: boolean;
    products: number; sellable: number; categories: number; sync: string | null; hours: string;
    accepted: number; pending: number; legacyCards: number;
    delivery?:Record<AstraChannel,{verified:boolean;cart?:boolean;notice?:string}>;
  };
};
export type ShoppingMemory = {
  query: string;
  shown?: string[];
  use?: string;
  room?: string;
  color?: string;
  max?: number;
  min?: number;
  specific?: boolean;
  asked?: string[];
  next?: string;
};
export const galleryVersion = 4;
export type Evidence = {
  approvedViews?: {file:string;reviewedAt:string}[];
  lesson?: import("./astra-learning").LessonRef;
  batchDigest?: string;
  bundle?: import("./astra-bundle").Bundle;
  resolution?: import("./astra-sales-resolution").SalesPlan;
  shopping?: ShoppingMemory;
  turnDigest?: string;
  medium?: "image" | "audio";
  mediaQuote?: {code:string;attachmentId:string};
  sequence?: import("./astra-photo-sequence").PhotoSequence;
  photoGuide?: {topic:import("./astra-photo-guide").PhotoTopic;attachmentId:string};
  recognized?: boolean;
  quotedPhotos?: boolean;
  comparison?: boolean;
  selected?: boolean;
  gallery?: boolean;
  gallerySummary?: boolean;
  galleryVersion?: number;
  photoPolicy?: boolean;
  catalogLink?: { url: string; photos: number };
  catalogRequested?: boolean;
  photoIntent?: "request" | "avoid" | "normal";
  hiddenPhotos?: string[];
  focus?: {
    topic: "spec" | "price" | "stock" | "volume" | "shipping" | "hours" | "location";
    detail?: string; quantity?: number; storeAnswer?: string;
  };
  reason: string; history: number; writer: string;
  products: { id?: string; code: string; name: string; price: string; stock?: number; photo: string | null; extraPhotos?: string[]; photoViews?: number[]; omitted?: number; caption?: string }[];
};
