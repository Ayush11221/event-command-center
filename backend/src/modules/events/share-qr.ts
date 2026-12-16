import { Prisma } from "@prisma/client";
import QRCode from "qrcode";
import { ApiError } from "../auth/errors.js";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import { lockManagementEvent } from "./management-command.js";

/** Returns a scannable SVG QR code pointing to a published/live public event's registration page. */
export async function getEventShareQr(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
) {
  const id = await deps.db.$transaction(
    async (tx) => {
      const { event } = await lockManagementEvent(tx, actor, eventId);
      if (
        event.visibility !== "PUBLIC" ||
        (event.state !== "PUBLISHED" && event.state !== "LIVE")
      ) {
        throw new ApiError(
          409,
          "EVENT_NOT_SHAREABLE",
          "QR poster is available for published or live public events.",
        );
      }
      return event.id;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  const shareUrl = `${deps.frontendOrigin.replace(/\/+$/, "")}/events/${encodeURIComponent(id)}`;
  const qrSvg = await QRCode.toString(shareUrl, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
  });

  return {
    event_id: id,
    share_url: shareUrl,
    qr_svg: qrSvg,
  };
}
