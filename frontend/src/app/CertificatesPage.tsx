import {
  ArrowRight,
  Award,
  Eye,
  Mail,
  Send,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { EventContextShell } from "../components/layout/EventContextShell";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import { currentActor, ProofError } from "../services/proof";
import { getAccountBilling } from "../services/billing";
import {
  bytesToDataUrl,
  certificateMessage,
  certificateRequest,
  CUSTOM_TEMPLATE_ID,
  fetchCertificateAssetBytes,
  fetchEventAssets,
  staffCertificatePath,
  uploadCertificateAsset,
  type CandidateRow,
  type CandidatesResponse,
  type Catalogue,
  type CertificateCustomization,
  type CertificateEventSummary,
  type CustomOverlayFieldKey,
  type StudioAssetDescriptor,
  type StudioTemplate,
} from "../services/certificates";
import { renderPdfFirstPageToDataUrl } from "../services/pdf-background";
import {
  batchPath,
  chunkRegistrationIds,
  type Batch,
} from "../services/certificate-delivery";
import {
  connectOperations,
  validCertificateBatchUpdate,
} from "../services/operations-realtime";
import { ProofEntry } from "./ProofEntry";
import { CertificateEventPicker } from "./certificates/CertificateEventPicker";
import {
  ParticipantRosterTable,
  type RosterFilter,
} from "./certificates/ParticipantRosterTable";
import { TemplateGallery } from "./certificates/TemplateGallery";
import {
  CUSTOM_TEMPLATE_OPTION,
  TemplateBrowserModal,
} from "./certificates/TemplateBrowserModal";
import { FontBrowserModal } from "./certificates/FontBrowserModal";
import { CertificateEditorForm } from "./certificates/CertificateEditorForm";
import {
  CustomTemplateSection,
  prepareUploadPayload,
} from "./certificates/CustomTemplateSection";
import { CustomCanvasEditorModal } from "./certificates/CustomCanvasEditorModal";
import { SignatureModal } from "./certificates/SignatureModal";
import { CertificateSpecimenPreview } from "./certificates/CertificateSpecimenPreview";
import {
  EmailMessageComposer,
  STUDIO_DEFAULT_EMAIL_BODY,
  STUDIO_DEFAULT_EMAIL_SUBJECT,
} from "./certificates/EmailMessageComposer";
import { EmailComposerModal } from "./certificates/EmailComposerModal";
import { DispatchProgressAnimation } from "./certificates/DispatchProgressAnimation";

type StudioStep = "recipients" | "design" | "email";

function buildCleanCustomization(
  raw: CertificateCustomization,
  templateId: string,
): CertificateCustomization | undefined {
  const out: CertificateCustomization = {};
  if (raw.title?.trim()) out.title = raw.title.trim();
  if (raw.subtitle?.trim()) out.subtitle = raw.subtitle.trim();
  if (raw.body?.trim()) out.body = raw.body.trim();
  if (raw.issuer?.trim()) out.issuer = raw.issuer.trim();
  if (raw.signatory_name?.trim())
    out.signatory_name = raw.signatory_name.trim();
  if (raw.signatory_role?.trim())
    out.signatory_role = raw.signatory_role.trim();
  if (raw.accent_color && /^#[0-9a-fA-F]{6}$/.test(raw.accent_color.trim())) {
    out.accent_color = raw.accent_color.trim().toUpperCase();
  }
  if (raw.show_qr_seal === false) out.show_qr_seal = false;
  if (raw.signature_asset_id) out.signature_asset_id = raw.signature_asset_id;
  if (templateId === CUSTOM_TEMPLATE_ID) {
    if (raw.custom_template_asset_id) {
      out.custom_template_asset_id = raw.custom_template_asset_id;
    }
    if (raw.custom_layout) {
      out.custom_layout = raw.custom_layout;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function CertificatesPage({
  eventId: initialEventId,
}: {
  eventId?: string;
}) {
  const [csrf, setCsrf] = useState<string | null>(null);
  const [organizerName, setOrganizerName] = useState("Event Organizer");
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [events, setEvents] = useState<CertificateEventSummary[]>([]);
  const [selectedEventId, setSelectedEventId] = useState(initialEventId ?? "");

  const [candidates, setCandidates] = useState<CandidatesResponse | null>(null);
  const [filter, setFilter] = useState<RosterFilter>("all");
  const [query, setQuery] = useState("");
  const [rosterLoading, setRosterLoading] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const [activeTab, setActiveTab] = useState<StudioStep>("recipients");
  const [templateId, setTemplateId] = useState("classic");
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [fontId, setFontId] = useState("plus-jakarta-sans");
  const [fontModalOpen, setFontModalOpen] = useState(false);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [eventAssets, setEventAssets] = useState<StudioAssetDescriptor[]>([]);
  const [assetPreviewUrls, setAssetPreviewUrls] = useState<
    Record<string, string>
  >({});
  const resolvingAssetIds = useRef<Set<string>>(new Set());
  const [selectedFieldKey, setSelectedFieldKey] =
    useState<CustomOverlayFieldKey>("recipient_name");
  const [customization, setCustomization] = useState<CertificateCustomization>({
    show_qr_seal: true,
  });

  const [emailSubject, setEmailSubject] = useState(
    STUDIO_DEFAULT_EMAIL_SUBJECT,
  );
  const [emailBody, setEmailBody] = useState(STUDIO_DEFAULT_EMAIL_BODY);
  const [replyToOrganizer, setReplyToOrganizer] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [canvasEditorOpen, setCanvasEditorOpen] = useState(false);
  const [canvasUploadBusy, setCanvasUploadBusy] = useState(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  const [activeBatches, setActiveBatches] = useState<Batch[]>([]);
  const [submittingDispatch, setSubmittingDispatch] = useState(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const [message, setMessage] = useState("");
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "critical">(
    "info",
  );
  const [verify, setVerify] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const lifecycle = useRef(new AbortController());
  const previewBlobRef = useRef<string | null>(null);
  const scopeVersion = useRef(0);
  const activeBatchesRef = useRef<Batch[]>([]);
  activeBatchesRef.current = activeBatches;

  const clearPreviewBlob = useCallback(() => {
    if (previewBlobRef.current) URL.revokeObjectURL(previewBlobRef.current);
    previewBlobRef.current = null;
    setPreviewUrl(null);
  }, []);

  const notify = useCallback(
    (msg: string, tone: "info" | "success" | "critical" = "info") => {
      setNoticeTone(tone);
      setMessage(msg);
    },
    [],
  );

  const handleFailure = useCallback(
    (error: unknown) => {
      notify(certificateMessage(error), "critical");
      if (error instanceof ProofError && error.status === 401) {
        lifecycle.current.abort();
        scopeVersion.current++;
        clearPreviewBlob();
        setCsrf(null);
        setVerify(true);
      }
    },
    [clearPreviewBlob, notify],
  );

  const fetchCandidates = useCallback(
    async (
      targetEventId: string,
      opts?: { cursor?: string | null; append?: boolean },
    ) => {
      const signal = lifecycle.current.signal;
      const version = scopeVersion.current;
      if (!targetEventId || signal.aborted) return;
      setRosterLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("filter", filter);
        params.set("limit", "50");
        if (query.trim()) params.set("q", query.trim());
        if (opts?.cursor) params.set("cursor", opts.cursor);
        const res = await certificateRequest<CandidatesResponse>(
          `/events/${encodeURIComponent(targetEventId)}/certificate-candidates?${params.toString()}`,
          signal,
        );
        if (signal.aborted || version !== scopeVersion.current) return;
        setCandidates((prev) =>
          opts?.append && prev
            ? {
                ...res,
                items: [...prev.items, ...res.items],
              }
            : res,
        );
      } catch (error) {
        if (!signal.aborted && version === scopeVersion.current) {
          handleFailure(error);
        }
      } finally {
        if (!signal.aborted && version === scopeVersion.current) {
          setRosterLoading(false);
        }
      }
    },
    [filter, handleFailure, query],
  );

  const loadWorkspace = useCallback(
    async (preferredEventId?: string) => {
      const signal = lifecycle.current.signal;
      const version = scopeVersion.current;
      setRosterLoading(true);
      try {
        const actor = await currentActor();
        const [catRes, evRes] = await Promise.all([
          certificateRequest<Catalogue>("/certificate-studio/catalog", signal),
          certificateRequest<{ items: CertificateEventSummary[] }>(
            "/certificates/events",
            signal,
          ),
        ]);
        if (signal.aborted || version !== scopeVersion.current) return;
        const templateItems = Array.isArray(catRes?.templates)
          ? catRes.templates
          : [];
        const fontItems = Array.isArray(catRes?.fonts) ? catRes.fonts : [];
        const eventItems = Array.isArray(evRes?.items) ? evRes.items : [];
        setCsrf(actor.csrf_token);
        setOrganizerName(actor.display_name?.trim() || "Event Organizer");
        void Promise.resolve()
          .then(() => getAccountBilling(signal))
          .then((billing) => {
            if (signal.aborted || version !== scopeVersion.current) return;
            const defaults = billing?.subscription?.brand_defaults;
            if (!defaults) return;
            setCustomization((prev) => ({
              ...prev,
              issuer:
                prev.issuer?.trim() ||
                defaults.workspace_brand_name?.trim() ||
                prev.issuer,
              signatory_name:
                prev.signatory_name?.trim() ||
                defaults.default_signatory_name?.trim() ||
                prev.signatory_name,
              signatory_role:
                prev.signatory_role?.trim() ||
                defaults.default_signatory_role?.trim() ||
                prev.signatory_role,
            }));
          })
          .catch(() => {});
        setVerify(false);
        setCatalogue({ templates: templateItems, fonts: fontItems });
        setEvents(eventItems);

        const defaultFont =
          fontItems.find((f) => f.font_id === "plus-jakarta-sans")?.font_id ??
          fontItems[0]?.font_id ??
          "sans";
        setFontId((cur) =>
          fontItems.some((f) => f.font_id === cur) ? cur : defaultFont,
        );

        const targetId =
          (preferredEventId &&
          eventItems.some((e) => e.event_id === preferredEventId)
            ? preferredEventId
            : null) ??
          preferredEventId ??
          eventItems.find((e) => e.state === "COMPLETED")?.event_id ??
          eventItems[0]?.event_id ??
          "";

        setSelectedEventId(targetId);
        if (
          targetId &&
          !initialEventId &&
          typeof window !== "undefined" &&
          window.location.pathname === "/certificates"
        ) {
          window.history.replaceState(
            null,
            "",
            `/certificates/${encodeURIComponent(targetId)}`,
          );
        }
      } catch (error) {
        if (!signal.aborted && version === scopeVersion.current) {
          handleFailure(error);
        }
      } finally {
        if (!signal.aborted && version === scopeVersion.current) {
          setRosterLoading(false);
        }
      }
    },
    [handleFailure, initialEventId],
  );

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    void loadWorkspace(initialEventId);
    const onHide = () => {
      controller.abort();
      scopeVersion.current++;
      clearPreviewBlob();
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      controller.abort();
      scopeVersion.current++;
      clearPreviewBlob();
      window.removeEventListener("pagehide", onHide);
    };
  }, [attempt, clearPreviewBlob, initialEventId, loadWorkspace]);

  useEffect(() => {
    if (!csrf || !selectedEventId) {
      setCandidates(null);
      return;
    }
    const timer = setTimeout(
      () => {
        void fetchCandidates(selectedEventId);
      },
      query ? 180 : 0,
    );
    return () => clearTimeout(timer);
  }, [csrf, fetchCandidates, filter, query, selectedEventId]);

  useEffect(() => {
    if (!csrf || !selectedEventId) {
      setEventAssets([]);
      return;
    }
    const controller = new AbortController();
    const version = scopeVersion.current;
    void fetchEventAssets(selectedEventId, undefined, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted && scopeVersion.current === version) {
          setEventAssets(items);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && scopeVersion.current === version) {
          setEventAssets([]);
        }
      });
    return () => controller.abort();
  }, [csrf, selectedEventId]);

  useEffect(() => {
    if (!csrf || !selectedEventId) return;
    const candidatesToResolve: StudioAssetDescriptor[] = [];
    for (const asset of eventAssets) {
      if (
        asset.asset_id === customization.signature_asset_id ||
        asset.asset_id === customization.custom_template_asset_id ||
        asset.kind === "SIGNATURE" ||
        (asset.kind === "CUSTOM_TEMPLATE" && templateId === CUSTOM_TEMPLATE_ID)
      ) {
        if (
          !assetPreviewUrls[asset.asset_id] &&
          !resolvingAssetIds.current.has(asset.asset_id)
        ) {
          candidatesToResolve.push(asset);
        }
      }
    }
    if (candidatesToResolve.length === 0) return;

    const controller = new AbortController();
    const version = scopeVersion.current;

    for (const asset of candidatesToResolve) {
      resolvingAssetIds.current.add(asset.asset_id);
      void fetchCertificateAssetBytes(
        selectedEventId,
        asset.asset_id,
        controller.signal,
      )
        .then(async ({ bytes, mimeType }) => {
          if (controller.signal.aborted || scopeVersion.current !== version) {
            return;
          }
          let dataUrl: string;
          if (mimeType === "application/pdf") {
            try {
              const rendered = await renderPdfFirstPageToDataUrl(bytes);
              dataUrl = rendered.dataUrl;
            } catch {
              return;
            }
          } else {
            dataUrl = bytesToDataUrl(bytes, mimeType);
          }
          if (!controller.signal.aborted && scopeVersion.current === version) {
            setAssetPreviewUrls((prev) => ({
              ...prev,
              [asset.asset_id]: dataUrl,
            }));
          }
        })
        .catch(() => {
          resolvingAssetIds.current.delete(asset.asset_id);
        });
    }

    return () => controller.abort();
  }, [
    assetPreviewUrls,
    csrf,
    customization.custom_template_asset_id,
    customization.signature_asset_id,
    eventAssets,
    selectedEventId,
    templateId,
  ]);

  const refreshActiveBatches = useCallback(async () => {
    const signal = lifecycle.current.signal;
    const version = scopeVersion.current;
    const currentBatches = activeBatchesRef.current;
    if (!selectedEventId || currentBatches.length === 0 || signal.aborted)
      return;
    try {
      const updated = await Promise.all(
        currentBatches.map((b) =>
          certificateRequest<{ batch: Batch }>(
            `${batchPath(selectedEventId)}/${encodeURIComponent(b.batch_id)}`,
            signal,
          ).then((r) => r.batch),
        ),
      );
      if (signal.aborted || version !== scopeVersion.current) return;
      setActiveBatches(updated);
      const stillRunning = updated.some(
        (b) =>
          b.pending_count > 0 ||
          b.delivery_counts.pending > 0 ||
          b.delivery_counts.sending > 0 ||
          b.failure_alert_status === "PENDING",
      );
      if (!stillRunning) {
        void fetchCandidates(selectedEventId);
      }
    } catch {
      // Non-fatal background sync error
    }
  }, [fetchCandidates, selectedEventId]);

  // Real-time Socket.IO subscription + polling fallback for batch progress & alerts
  const batchIdsKey = activeBatches.map((b) => b.batch_id).join(",");
  const hasPendingProgress = activeBatches.some(
    (b) =>
      b.pending_count > 0 ||
      b.delivery_counts.pending > 0 ||
      b.delivery_counts.sending > 0 ||
      b.failure_alert_status === "PENDING" ||
      (b.failure_alert_status === null &&
        (b.failed_count > 0 ||
          b.delivery_counts.failed > 0 ||
          b.delivery_counts.unknown > 0)),
  );

  useEffect(() => {
    if (!selectedEventId || !batchIdsKey || !hasPendingProgress) return;
    const batchIds = batchIdsKey.split(",").filter(Boolean);
    const sockets: ReturnType<typeof connectOperations>[] = [];

    if (typeof window !== "undefined" && import.meta.env.VITE_API_ORIGIN) {
      for (const bId of batchIds) {
        const socket = connectOperations();
        socket.on("connect", () => {
          socket.emit(
            "certificates.subscribe",
            { event_id: selectedEventId, batch_id: bId },
            (ack: { ok?: boolean; batch?: Batch }) => {
              if (ack?.ok && ack.batch) {
                setActiveBatches((prev) =>
                  prev.map((row) =>
                    row.batch_id === ack.batch!.batch_id ? ack.batch! : row,
                  ),
                );
              }
            },
          );
        });
        socket.on("certificate.batch.progress", (payload: unknown) => {
          if (validCertificateBatchUpdate(payload, selectedEventId, bId)) {
            setActiveBatches((prev) =>
              prev.map((row) =>
                row.batch_id === payload.batch.batch_id ? payload.batch : row,
              ),
            );
          }
        });
        socket.connect();
        sockets.push(socket);
      }
    }

    const poll = setInterval(() => {
      void refreshActiveBatches();
    }, 1500);

    return () => {
      clearInterval(poll);
      for (const socket of sockets) {
        socket.emit("certificates.unsubscribe");
        socket.disconnect();
      }
    };
  }, [batchIdsKey, hasPendingProgress, refreshActiveBatches, selectedEventId]);

  const templates = catalogue?.templates ?? [];
  const fonts = catalogue?.fonts ?? [];
  const selectedTemplate = useMemo(
    () =>
      templateId === CUSTOM_TEMPLATE_ID
        ? CUSTOM_TEMPLATE_OPTION
        : templates.find((t) => t.template_id === templateId),
    [templateId, templates],
  );
  const selectedFont = useMemo(
    () => fonts.find((f) => f.font_id === fontId),
    [fontId, fonts],
  );
  const savedSignatures = useMemo(
    () => eventAssets.filter((asset) => asset.kind === "SIGNATURE"),
    [eventAssets],
  );
  const savedCustomTemplates = useMemo(
    () => eventAssets.filter((asset) => asset.kind === "CUSTOM_TEMPLATE"),
    [eventAssets],
  );
  const activeCustomAsset = useMemo(
    () =>
      savedCustomTemplates.find(
        (asset) => asset.asset_id === customization.custom_template_asset_id,
      ) ?? null,
    [customization.custom_template_asset_id, savedCustomTemplates],
  );
  const selectedEvent = useMemo(
    () =>
      events.find((e) => e.event_id === selectedEventId) ??
      candidates?.event ??
      null,
    [candidates?.event, events, selectedEventId],
  );

  const sampleRecipientName = useMemo(() => {
    for (const id of selectedIds) {
      const ov = overrides[id]?.trim();
      if (ov) return ov;
      const item = candidates?.items.find((r) => r.registration_id === id);
      if (item?.resolved_recipient_name) return item.resolved_recipient_name;
    }
    const namedItem = candidates?.items.find((r) => r.resolved_recipient_name);
    return namedItem?.resolved_recipient_name ?? "Alexandria Morgan";
  }, [candidates?.items, overrides, selectedIds]);

  const longestRecipientName = useMemo(() => {
    let best = "";
    for (const item of candidates?.items ?? []) {
      const candidate =
        overrides[item.registration_id]?.trim() ||
        item.resolved_recipient_name?.trim() ||
        "";
      if (candidate.length > best.length) best = candidate;
    }
    return best || undefined;
  }, [candidates?.items, overrides]);

  function switchEvent(nextEventId: string) {
    if (!nextEventId || nextEventId === selectedEventId) return;
    scopeVersion.current++;
    clearPreviewBlob();
    resolvingAssetIds.current.clear();
    setSelectedEventId(nextEventId);
    setSelectedIds(new Set());
    setOverrides({});
    setEventAssets([]);
    setAssetPreviewUrls({});
    setCustomization((prev) => ({
      ...prev,
      signature_asset_id: null,
      custom_template_asset_id: null,
    }));
    setActiveBatches([]);
    setConfirmRevokeId(null);
    setMessage("");
    if (typeof window !== "undefined") {
      window.history.pushState(
        null,
        "",
        `/certificates/${encodeURIComponent(nextEventId)}`,
      );
    }
  }

  function applyTemplateSelection(tpl: StudioTemplate) {
    clearPreviewBlob();
    setTemplateId(tpl.template_id);
    if (
      tpl.default_font_id &&
      fonts.some((f) => f.font_id === tpl.default_font_id)
    ) {
      setFontId(tpl.default_font_id);
    }
    setCustomization((prev) => ({
      ...prev,
      accent_color: tpl.accent_color ?? prev.accent_color,
      ...(tpl.template_id === CUSTOM_TEMPLATE_ID &&
      !prev.custom_template_asset_id &&
      savedCustomTemplates[0]
        ? { custom_template_asset_id: savedCustomTemplates[0].asset_id }
        : {}),
    }));
  }

  function registerUploadedAsset(
    asset: StudioAssetDescriptor,
    previewDataUrl?: string,
  ) {
    setEventAssets((prev) => {
      if (prev.some((item) => item.asset_id === asset.asset_id)) return prev;
      return [asset, ...prev];
    });
    if (previewDataUrl) {
      setAssetPreviewUrls((prev) => ({
        ...prev,
        [asset.asset_id]: previewDataUrl,
      }));
    }
  }

  function removeDeletedAsset(assetId: string) {
    setEventAssets((prev) => prev.filter((a) => a.asset_id !== assetId));
    setAssetPreviewUrls((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
    setCustomization((prev) =>
      prev.custom_template_asset_id === assetId
        ? { ...prev, custom_template_asset_id: null }
        : prev,
    );
    notify("Unused template removed.", "info");
  }

  async function uploadFromCanvas(file: File) {
    if (!csrf || !selectedEventId || canvasUploadBusy) return;
    setCanvasUploadBusy(true);
    try {
      const prepared = await prepareUploadPayload(file);
      const asset = await uploadCertificateAsset(
        selectedEventId,
        csrf,
        {
          kind: "CUSTOM_TEMPLATE",
          mime_type: prepared.mime_type,
          data_base64: prepared.data_base64,
        },
        lifecycle.current.signal,
      );
      registerUploadedAsset(asset, prepared.previewDataUrl);
      clearPreviewBlob();
      setCustomization((prev) => ({
        ...prev,
        custom_template_asset_id: asset.asset_id,
      }));
    } catch (error) {
      if (error instanceof Error && error.message === "MULTI_PAGE_PDF") {
        notify(
          "Custom PDF templates must be single-page documents.",
          "critical",
        );
      } else if (error instanceof Error && error.message === "PDF_TOO_LARGE") {
        notify("PDF backgrounds must be 10 MB or smaller.", "critical");
      } else if (
        error instanceof Error &&
        error.message === "UNSUPPORTED_FILE"
      ) {
        notify("Upload a PNG, JPEG, or single-page PDF file.", "critical");
      } else {
        handleFailure(error);
      }
    } finally {
      setCanvasUploadBusy(false);
    }
  }

  async function selectAllReady() {
    if (!selectedEventId) return;
    const signal = lifecycle.current.signal;
    try {
      const allReadyIds: string[] = [];
      let cursor: string | null | undefined = null;
      do {
        const params = new URLSearchParams({ filter: "ready", limit: "100" });
        if (cursor) params.set("cursor", cursor);
        const page = await certificateRequest<CandidatesResponse>(
          `/events/${encodeURIComponent(selectedEventId)}/certificate-candidates?${params.toString()}`,
          signal,
        );
        for (const item of page.items) allReadyIds.push(item.registration_id);
        cursor = page.next_cursor;
      } while (cursor && !signal.aborted);

      if (!signal.aborted) {
        setSelectedIds(new Set(allReadyIds));
        notify(
          `Selected ${allReadyIds.length} ready checked-in attendee(s).`,
          "info",
        );
      }
    } catch (error) {
      handleFailure(error);
    }
  }

  async function renderServerPreview(row?: CandidateRow) {
    if (!csrf || !selectedEventId || previewBusy) return;
    if (
      templateId === CUSTOM_TEMPLATE_ID &&
      !customization.custom_template_asset_id
    ) {
      notify(
        "Upload or select a custom background artwork before generating the server PDF preview.",
        "critical",
      );
      setActiveTab("design");
      return;
    }
    setPreviewBusy(true);
    clearPreviewBlob();
    try {
      const cleanCustom = buildCleanCustomization(customization, templateId);
      const blob = await certificateRequest<Blob>(
        `/events/${encodeURIComponent(selectedEventId)}/certificate-preview`,
        lifecycle.current.signal,
        {
          csrf,
          body: {
            template_id: templateId,
            template_version: 1,
            font_id: fontId,
            ...(cleanCustom ? { customization: cleanCustom } : {}),
            ...(row
              ? { registration_id: row.registration_id }
              : { preview_name: sampleRecipientName }),
          },
        },
      );
      previewBlobRef.current = URL.createObjectURL(blob);
      setPreviewUrl(previewBlobRef.current);
      notify("Rendered official server A4 PDF preview.", "info");
    } catch (error) {
      handleFailure(error);
    } finally {
      setPreviewBusy(false);
    }
  }

  async function retryDeliveryRow(row: CandidateRow) {
    if (!csrf || !selectedEventId || busyRowId) return;
    setBusyRowId(row.registration_id);
    try {
      await certificateRequest(
        staffCertificatePath(selectedEventId, row.registration_id) +
          "/delivery/retry",
        lifecycle.current.signal,
        { csrf, key: crypto.randomUUID(), body: {} },
      );
      notify("Retry email delivery queued for attendee.", "success");
      await fetchCandidates(selectedEventId);
    } catch (error) {
      handleFailure(error);
    } finally {
      setBusyRowId(null);
    }
  }

  async function revokeRow(row: CandidateRow) {
    if (!csrf || !selectedEventId || busyRowId) return;
    if (confirmRevokeId !== row.registration_id) {
      setConfirmRevokeId(row.registration_id);
      return;
    }
    setBusyRowId(row.registration_id);
    try {
      await certificateRequest(
        staffCertificatePath(selectedEventId, row.registration_id) + "/revoke",
        lifecycle.current.signal,
        { csrf, key: crypto.randomUUID(), body: {} },
      );
      setConfirmRevokeId(null);
      notify("Certificate permanently revoked.", "info");
      await fetchCandidates(selectedEventId);
    } catch (error) {
      handleFailure(error);
    } finally {
      setBusyRowId(null);
    }
  }

  async function distributeCertificates() {
    if (!csrf || !selectedEventId || submittingDispatch) return;
    const ids = [...selectedIds];
    if (ids.length === 0) {
      notify(
        "Select at least one checked-in attendee to send certificates.",
        "info",
      );
      setActiveTab("recipients");
      return;
    }

    const rowMap = new Map(
      (candidates?.items ?? []).map((r) => [r.registration_id, r]),
    );
    const missing = ids.filter((id) => {
      const row = rowMap.get(id);
      if (!row || row.certificate_state === "ISSUED") return false;
      const ov = overrides[id]?.trim();
      return !ov && !row.resolved_recipient_name;
    });
    if (missing.length > 0) {
      notify(
        `${missing.length} selected attendee(s) need a print name entered before PDFs can be generated.`,
        "critical",
      );
      setActiveTab("recipients");
      return;
    }

    if (
      templateId === CUSTOM_TEMPLATE_ID &&
      !customization.custom_template_asset_id
    ) {
      notify(
        "Upload or select a custom background artwork before distributing custom certificates.",
        "critical",
      );
      setActiveTab("design");
      return;
    }

    setSubmittingDispatch(true);
    setActiveBatches([]);
    try {
      const chunks = chunkRegistrationIds(ids, 100);
      const cleanCustom = buildCleanCustomization(customization, templateId);
      const subj = emailSubject.trim();
      const body = emailBody.trim();
      const createdBatches: Batch[] = [];

      for (const chunk of chunks) {
        const chunkOverrides: Record<string, string> = {};
        for (const id of chunk) {
          const val = overrides[id]?.trim();
          if (val) chunkOverrides[id] = val;
        }
        const res = await certificateRequest<{ batch: Batch }>(
          batchPath(selectedEventId),
          lifecycle.current.signal,
          {
            csrf,
            key: crypto.randomUUID(),
            body: {
              registration_ids: chunk,
              template_id: templateId,
              template_version: 1,
              font_id: fontId,
              ...(cleanCustom ? { customization: cleanCustom } : {}),
              ...(subj ? { email_subject: subj } : {}),
              ...(body ? { email_body: body } : {}),
              reply_to_organizer: replyToOrganizer,
              ...(Object.keys(chunkOverrides).length
                ? { recipient_overrides: chunkOverrides }
                : {}),
            },
          },
        );
        createdBatches.push(res.batch);
      }

      setActiveBatches(createdBatches);
      notify(
        `Queued ${ids.length} certificate(s) across ${createdBatches.length} batch(es). Tracking live delivery…`,
        "success",
      );
    } catch (error) {
      handleFailure(error);
    } finally {
      setSubmittingDispatch(false);
    }
  }

  return (
    <main className="page-shell public-page cert-page">
      {selectedEventId && selectedEvent ? (
        <EventContextShell
          eventId={selectedEventId}
          eventName={selectedEvent.name}
          title="Certificate Studio"
          subtitle="Pick a completed or live event, customize templates & Google Fonts typography, personalize your email, and send certificates across the roster in one click."
          statusLabel={selectedEvent.state}
          statusTone={selectedEvent.state === "LIVE" ? "live" : "completed"}
          activeTab="certificates"
          onRefresh={() => {
            void loadWorkspace(selectedEventId);
            if (selectedEventId) void fetchCandidates(selectedEventId);
          }}
          refreshLabel="Refresh roster"
          refreshBusy={rosterLoading}
        />
      ) : (
        <div className="page-heading cert-page-hero">
          <div>
            <h1>Certificate Studio</h1>
            <p className="cert-page-lead">
              Pick a completed or live event, customize templates &amp; Google
              Fonts typography, personalize your email, and send certificates
              across the roster in one click.
            </p>
          </div>
        </div>
      )}

      <AutoFadeNotice
        message={message}
        tone={noticeTone}
        className="notice"
        onClear={() => setMessage("")}
      />

      {verify && (
        <ProofEntry
          onAccountAuthenticated={() => setAttempt((value) => value + 1)}
        />
      )}

      {csrf && catalogue && (
        <>
          <CertificateEventPicker
            events={events}
            selectedEventId={selectedEventId}
            loading={rosterLoading}
            onSelectEvent={switchEvent}
            onRefresh={() => {
              void loadWorkspace(selectedEventId);
              if (selectedEventId) void fetchCandidates(selectedEventId);
            }}
          />

          {selectedEvent ? (
            <>
              <DispatchProgressAnimation
                batches={activeBatches}
                submitting={submittingDispatch}
                onRefresh={() => void refreshActiveBatches()}
              />

              <div className="certificates-workspace-grid cert-studio-grid">
                <div className="cert-workspace-left">
                  <div className="cert-toolbar-row">
                    <div
                      className="view-switch cert-mode-switch cert-studio-steps"
                      role="tablist"
                      aria-label="Certificate Studio workflow steps"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "recipients"}
                        onClick={() => setActiveTab("recipients")}
                      >
                        <Users aria-hidden="true" className="size-3.5" />
                        <span>1. Attendees ({selectedIds.size} selected)</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "design"}
                        onClick={() => setActiveTab("design")}
                      >
                        <Sparkles aria-hidden="true" className="size-3.5" />
                        <span>2. Design &amp; Fonts</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "email"}
                        onClick={() => setActiveTab("email")}
                      >
                        <Mail aria-hidden="true" className="size-3.5" />
                        <span>3. Email &amp; Send</span>
                      </button>
                    </div>
                  </div>

                  {activeTab === "recipients" && (
                    <ParticipantRosterTable
                      candidates={candidates}
                      loading={rosterLoading}
                      filter={filter}
                      query={query}
                      selectedIds={selectedIds}
                      overrides={overrides}
                      busyActionId={busyRowId}
                      confirmRevokeId={confirmRevokeId}
                      onFilterChange={setFilter}
                      onQueryChange={setQuery}
                      onToggleId={(id) =>
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(id)) next.delete(id);
                          else next.add(id);
                          return next;
                        })
                      }
                      onSelectAllReady={() => void selectAllReady()}
                      onClearSelection={() => setSelectedIds(new Set())}
                      onOverrideName={(id, name) =>
                        setOverrides((prev) => ({ ...prev, [id]: name }))
                      }
                      onLoadMore={() =>
                        void fetchCandidates(selectedEventId, {
                          cursor: candidates?.next_cursor,
                          append: true,
                        })
                      }
                      onPreviewPdf={(row) => void renderServerPreview(row)}
                      onRetryDelivery={(row) => void retryDeliveryRow(row)}
                      onRevokeCertificate={(row) => void revokeRow(row)}
                    />
                  )}

                  {activeTab === "design" && (
                    <section
                      className="certificate-panel cert-design-panel"
                      aria-label="Template and typography customization"
                    >
                      <div className="cert-panel-header">
                        <h2>2. Template &amp; Google Fonts Studio</h2>
                        <p>
                          Choose from {templates.length} A4 certificate layouts
                          and {fonts.length} self-hosted Google Font families.
                        </p>
                      </div>
                      <TemplateGallery
                        templates={templates}
                        selectedTemplateId={templateId}
                        customAsset={activeCustomAsset}
                        onOpenBrowser={() => setTemplateModalOpen(true)}
                        onSelectCustom={() =>
                          applyTemplateSelection(CUSTOM_TEMPLATE_OPTION)
                        }
                      />
                      {templateId === CUSTOM_TEMPLATE_ID && (
                        <CustomTemplateSection
                          eventId={selectedEventId}
                          csrf={csrf}
                          savedTemplates={savedCustomTemplates}
                          assetPreviewUrls={assetPreviewUrls}
                          onAssetDeleted={removeDeletedAsset}
                          onOpenVisualEditor={() => setCanvasEditorOpen(true)}
                          activeAssetId={customization.custom_template_asset_id}
                          customLayout={customization.custom_layout}
                          selectedFieldKey={selectedFieldKey}
                          onSelectAsset={(assetId) => {
                            clearPreviewBlob();
                            setCustomization((prev) => ({
                              ...prev,
                              custom_template_asset_id: assetId,
                            }));
                          }}
                          onAssetUploaded={(asset, dataUrl) => {
                            registerUploadedAsset(asset, dataUrl);
                          }}
                          onChangeLayout={(nextLayout) => {
                            clearPreviewBlob();
                            setCustomization((prev) => ({
                              ...prev,
                              custom_layout: nextLayout,
                            }));
                          }}
                          onSelectFieldKey={setSelectedFieldKey}
                        />
                      )}
                      <CertificateEditorForm
                        selectedTemplate={selectedTemplate}
                        selectedFont={selectedFont}
                        fontCount={fonts.length}
                        customization={customization}
                        signaturePreviewUrl={
                          customization.signature_asset_id
                            ? (assetPreviewUrls[
                                customization.signature_asset_id
                              ] ?? null)
                            : null
                        }
                        onChange={setCustomization}
                        onOpenFontBrowser={() => setFontModalOpen(true)}
                        onOpenSignatureModal={() => setSignatureModalOpen(true)}
                        onClearSignature={() => {
                          clearPreviewBlob();
                          setCustomization((prev) => ({
                            ...prev,
                            signature_asset_id: null,
                          }));
                        }}
                        onResetDefaults={() => {
                          clearPreviewBlob();
                          setCustomization({
                            show_qr_seal: true,
                            ...(templateId === CUSTOM_TEMPLATE_ID &&
                            customization.custom_template_asset_id
                              ? {
                                  custom_template_asset_id:
                                    customization.custom_template_asset_id,
                                }
                              : {}),
                          });
                        }}
                      />
                    </section>
                  )}

                  {activeTab === "email" && (
                    <EmailMessageComposer
                      emailSubject={emailSubject}
                      emailBody={emailBody}
                      replyToOrganizer={replyToOrganizer}
                      sampleRecipientName={sampleRecipientName}
                      eventName={selectedEvent.name}
                      organizerName={
                        customization.signatory_name?.trim() || organizerName
                      }
                      onOpenComposer={() => setEmailModalOpen(true)}
                    />
                  )}

                  <div className="cert-distribute-bar">
                    <div className="cert-distribute-summary">
                      <strong>{selectedIds.size} attendee(s) selected</strong>
                      <span>
                        {selectedTemplate?.name ?? templateId} ·{" "}
                        {selectedFont?.family ?? fontId}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="cert-send-cta"
                      disabled={submittingDispatch || selectedIds.size === 0}
                      onClick={() => void distributeCertificates()}
                    >
                      <Send aria-hidden="true" className="size-4" />
                      <span>
                        {submittingDispatch
                          ? "Sending…"
                          : "Send & Distribute Certificates"}
                      </span>
                    </button>
                  </div>
                </div>

                <CertificateSpecimenPreview
                  templateId={templateId}
                  templateDescriptor={selectedTemplate}
                  fontDescriptor={selectedFont}
                  allFonts={fonts}
                  onOpenVisualEditor={
                    templateId === CUSTOM_TEMPLATE_ID
                      ? () => setCanvasEditorOpen(true)
                      : undefined
                  }
                  customization={customization}
                  sampleRecipientName={sampleRecipientName}
                  longestRecipientName={longestRecipientName}
                  eventName={selectedEvent.name}
                  eventStartAt={selectedEvent.start_at}
                  eventTimeZone={selectedEvent.time_zone}
                  previewBlobUrl={previewUrl}
                  previewBusy={previewBusy}
                  signaturePreviewUrl={
                    customization.signature_asset_id
                      ? (assetPreviewUrls[customization.signature_asset_id] ??
                        null)
                      : null
                  }
                  customBackgroundUrl={
                    customization.custom_template_asset_id
                      ? (assetPreviewUrls[
                          customization.custom_template_asset_id
                        ] ?? null)
                      : null
                  }
                  customBackgroundAsset={activeCustomAsset}
                  selectedFieldKey={selectedFieldKey}
                  onSelectFieldKey={setSelectedFieldKey}
                  onChangeCustomLayout={(nextLayout) => {
                    clearPreviewBlob();
                    setCustomization((prev) => ({
                      ...prev,
                      custom_layout: nextLayout,
                    }));
                  }}
                  onGenerateServerPreview={() => void renderServerPreview()}
                />
              </div>

              {!(
                templateModalOpen ||
                fontModalOpen ||
                signatureModalOpen ||
                emailModalOpen ||
                canvasEditorOpen ||
                mobilePreviewOpen
              ) && (
                <div
                  className="cert-mobile-action-bar"
                  role="toolbar"
                  aria-label="Certificate quick actions"
                >
                  <button
                    type="button"
                    className="v3-btn v3-btn-md v3-btn-outline"
                    onClick={() => setMobilePreviewOpen(true)}
                  >
                    <Eye aria-hidden="true" size={15} />
                    <span>Preview</span>
                  </button>
                  {activeTab === "email" ? (
                    <button
                      type="button"
                      className="v3-btn v3-btn-md v3-btn-primary"
                      disabled={submittingDispatch || selectedIds.size === 0}
                      onClick={() => void distributeCertificates()}
                    >
                      <Send aria-hidden="true" size={15} />
                      <span>
                        {submittingDispatch
                          ? "Sending…"
                          : `Send (${selectedIds.size})`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="v3-btn v3-btn-md v3-btn-primary"
                      onClick={() => {
                        setActiveTab(
                          activeTab === "recipients" ? "design" : "email",
                        );
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      <span>
                        {activeTab === "recipients"
                          ? "Next: Design"
                          : "Next: Email"}
                      </span>
                      <ArrowRight aria-hidden="true" size={15} />
                    </button>
                  )}
                </div>
              )}

              {mobilePreviewOpen && (
                <div
                  className="cert-mobile-preview-backdrop"
                  role="presentation"
                  onClick={(e) => {
                    if (e.target === e.currentTarget)
                      setMobilePreviewOpen(false);
                  }}
                >
                  <div
                    className="cert-mobile-preview-sheet"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Certificate preview"
                  >
                    <div className="cert-mobile-preview-head">
                      <strong>Certificate preview</strong>
                      <button
                        type="button"
                        className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
                        aria-label="Close certificate preview"
                        onClick={() => setMobilePreviewOpen(false)}
                      >
                        <X aria-hidden="true" size={15} />
                      </button>
                    </div>
                    <div className="cert-mobile-preview-body">
                      {(() => {
                        const bg = customization.custom_template_asset_id
                          ? (assetPreviewUrls[
                              customization.custom_template_asset_id
                            ] ?? null)
                          : null;
                        return (
                          <CertificateSpecimenPreview
                            templateId={templateId}
                            templateDescriptor={selectedTemplate}
                            fontDescriptor={selectedFont}
                            allFonts={fonts}
                            customization={customization}
                            sampleRecipientName={sampleRecipientName}
                            eventName={selectedEvent.name}
                            eventStartAt={selectedEvent.start_at}
                            eventTimeZone={selectedEvent.time_zone}
                            previewBlobUrl={previewUrl}
                            previewBusy={previewBusy}
                            signaturePreviewUrl={
                              customization.signature_asset_id
                                ? (assetPreviewUrls[
                                    customization.signature_asset_id
                                  ] ?? null)
                                : null
                            }
                            customBackgroundUrl={bg}
                            customBackgroundAsset={activeCustomAsset}
                            onGenerateServerPreview={() =>
                              void renderServerPreview()
                            }
                          />
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}

              <CustomCanvasEditorModal
                open={canvasEditorOpen && templateId === CUSTOM_TEMPLATE_ID}
                customization={customization}
                primaryFont={selectedFont}
                allFonts={fonts}
                sampleRecipientName={sampleRecipientName}
                longestRecipientName={longestRecipientName}
                eventName={selectedEvent.name}
                eventStartAt={selectedEvent.start_at}
                eventTimeZone={selectedEvent.time_zone}
                signaturePreviewUrl={
                  customization.signature_asset_id
                    ? (assetPreviewUrls[customization.signature_asset_id] ??
                      null)
                    : null
                }
                customBackgroundUrl={
                  customization.custom_template_asset_id
                    ? (assetPreviewUrls[
                        customization.custom_template_asset_id
                      ] ?? null)
                    : null
                }
                customBackgroundAsset={activeCustomAsset}
                selectedFieldKey={selectedFieldKey}
                uploadBusy={canvasUploadBusy}
                previewBusy={previewBusy}
                onSelectFieldKey={setSelectedFieldKey}
                onChangeCustomization={(next) => {
                  clearPreviewBlob();
                  setCustomization(next);
                }}
                onOpenSignatureModal={() => setSignatureModalOpen(true)}
                onUploadFile={(file) => void uploadFromCanvas(file)}
                onRenderServerPreview={() => void renderServerPreview()}
                onClose={() => setCanvasEditorOpen(false)}
              />

              <TemplateBrowserModal
                open={templateModalOpen}
                templates={templates}
                selectedTemplateId={templateId}
                onSelectTemplate={applyTemplateSelection}
                onClose={() => setTemplateModalOpen(false)}
              />

              <FontBrowserModal
                open={fontModalOpen}
                fonts={fonts}
                selectedFontId={fontId}
                initialPreviewText={`${sampleRecipientName} — ${selectedEvent.name}`}
                onSelectFont={(font) => {
                  clearPreviewBlob();
                  setFontId(font.font_id);
                }}
                onClose={() => setFontModalOpen(false)}
              />

              <SignatureModal
                open={signatureModalOpen}
                eventId={selectedEventId}
                csrf={csrf}
                activeSignatureId={customization.signature_asset_id}
                savedSignatures={savedSignatures}
                assetPreviewUrls={assetPreviewUrls}
                onUploaded={(asset, dataUrl) => {
                  registerUploadedAsset(asset, dataUrl);
                }}
                onSelectSignature={(assetId) => {
                  clearPreviewBlob();
                  setCustomization((prev) => ({
                    ...prev,
                    signature_asset_id: assetId,
                  }));
                }}
                onClose={() => setSignatureModalOpen(false)}
              />

              <EmailComposerModal
                open={emailModalOpen}
                initialSubject={emailSubject}
                initialBody={emailBody}
                initialReplyTo={replyToOrganizer}
                sampleRecipientName={sampleRecipientName}
                eventName={selectedEvent.name}
                organizerName={
                  customization.signatory_name?.trim() || organizerName
                }
                onSave={({
                  emailSubject: nextSubj,
                  emailBody: nextBody,
                  replyToOrganizer: nextReply,
                }) => {
                  setEmailSubject(nextSubj);
                  setEmailBody(nextBody);
                  setReplyToOrganizer(nextReply);
                }}
                onClose={() => setEmailModalOpen(false)}
              />
            </>
          ) : (
            <section className="certificate-panel cert-no-events-card">
              <Award aria-hidden="true" className="size-7" />
              <h2>No Completed or Live events available</h2>
              <p>
                Publish an event and record check-ins at your venue gates before
                opening Certificate Studio.
              </p>
              <a href="/" className="secondary-button-link">
                Return to Event workspace
              </a>
            </section>
          )}
        </>
      )}
    </main>
  );
}
