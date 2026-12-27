import { rockyInformationReply } from "@/lib/rocky-engine";
import { buildPublicWhatsappHref } from "@/lib/utils";
import { createAstraPost } from "@/lib/astra/route-handler";
import { createAstraCatalog } from "@/lib/shop-assistant";

const post = createAstraPost({ catalog: createAstraCatalog(), advisorUrl: buildPublicWhatsappHref(), informationReply: rockyInformationReply });

export async function POST(request: Request) {
  return post(request);
}
