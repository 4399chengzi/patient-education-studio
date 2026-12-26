import { useEffect, useMemo, useRef, useState } from "react";
import {
  preparationSignature,
  preparationSignatureHash,
  type PreparationReference,
  type PreparationState,
} from "@shared/preparation";
import {
  REFERENCE_COMPLIANCE_DETAILS,
  REFERENCE_COMPLIANCE_SPEC_VERSION,
} from "@shared/reference-governance";
import { Icon } from "@/icons";
import { Modal } from "@/pages/Home/Modal";

interface WizardComplianceProps {
  prep: PreparationState;
  busy?: boolean;
  hideReminder?: boolean;
  onConfirm: (payload: {
    confirmedSourceAuthenticity: boolean;
    confirmedUsagePermission: boolean;
    confirmedInternalScenario?: boolean;
  }) => Promise<void>;
}

export function needsInternalScenario(references: PreparationReference[]): boolean {
  return references.some(
    (reference: PreparationReference) =>
      reference.kind === "internal" ||
      reference.sourceType.startsWith("INTERNAL_") ||
      reference.sourceType === "APPROVED_PRODUCT_INFO",
  );
}

export function isComplianceConfirmed(prep: PreparationState): boolean {
  const confirmation = prep.complianceConfirmation;
  if (!confirmation) return false;
  if (
    !confirmation.confirmedSourceAuthenticity ||
    !confirmation.confirmedUsagePermission
  ) {
    return false;
  }
  if (needsInternalScenario(prep.references) && confirmation.confirmedInternalScenario !== true) {
    return false;
  }
  return confirmation.signature === preparationSignatureHash(prep);
}

export function WizardCompliance({ prep, busy = false, hideReminder = false, onConfirm }: WizardComplianceProps) {
  const signature = useMemo(() => preparationSignature(prep), [prep]);
  const confirmationSignature = useMemo(() => preparationSignatureHash(prep), [prep]);
  const saved = prep.complianceConfirmation;
  const savedCurrent = Boolean(
    saved && saved.signature === confirmationSignature,
  );
  const needsInternal = useMemo(
    () => needsInternalScenario(prep.references),
    [prep.references],
  );
  const [confirmedSource, setConfirmedSource] = useState(
    savedCurrent && saved?.confirmedSourceAuthenticity === true,
  );
  const [confirmedUsage, setConfirmedUsage] = useState(
    savedCurrent && saved?.confirmedUsagePermission === true,
  );
  const [confirmedInternal, setConfirmedInternal] = useState(
    savedCurrent && saved?.confirmedInternalScenario === true,
  );
  const [specOpen, setSpecOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [retryTick, setRetryTick] = useState(0);
  const lastSentRef = useRef("");
  const signatureRef = useRef(signature);
  signatureRef.current = signature;

  useEffect(() => {
    setConfirmedSource(Boolean(savedCurrent && saved?.confirmedSourceAuthenticity));
    setConfirmedUsage(Boolean(savedCurrent && saved?.confirmedUsagePermission));
    setConfirmedInternal(Boolean(savedCurrent && saved?.confirmedInternalScenario));
    setConfirmError("");
    lastSentRef.current = "";
  }, [signature, savedCurrent]);

  const allChecked =
    confirmedSource && confirmedUsage && (!needsInternal || confirmedInternal);
  const confirmedCurrent = isComplianceConfirmed(prep);

  useEffect(() => {
    if (!prep.references.length) return;
    if (!allChecked || confirmedCurrent || confirming || busy) return;
    const key = `${signature}:${confirmedSource ? "1" : "0"}:${confirmedUsage ? "1" : "0"}:${confirmedInternal ? "1" : "0"}`;
    if (lastSentRef.current === key) return;
    lastSentRef.current = key;
    setConfirming(true);
    setConfirmError("");
    onConfirm({
      confirmedSourceAuthenticity: confirmedSource,
      confirmedUsagePermission: confirmedUsage,
      ...(needsInternal ? { confirmedInternalScenario: confirmedInternal } : {}),
    })
      .catch((error: unknown) => {
        setConfirmError(error instanceof Error ? error.message : "资料使用确认未完成");
      })
      .finally(() => setConfirming(false));
  }, [
    allChecked,
    busy,
    confirmedCurrent,
    confirmedInternal,
    confirmedSource,
    confirmedUsage,
    confirming,
    needsInternal,
    onConfirm,
    prep.references.length,
    retryTick,
    signature,
  ]);

  return (
    <div className="wz-compliance">
      {!hideReminder ? (
        <div className="wz-compliance-line">
          <span>
            <Icon name="alert" size={14} />
            请使用已核实的公开资料或公司授权的内部患教资料。
          </span>
          <button
            type="button"
            className="wz-link-btn"
            onClick={() => setSpecOpen(true)}
          >
            查看规范
          </button>
        </div>
      ) : null}
      {prep.references.length ? (
        <div className="wz-compliance-checks" aria-label="资料使用确认">
          <label className="wz-check-line">
            <input
              type="checkbox"
              checked={confirmedSource}
              onChange={(event) => {
                setConfirmedSource(event.target.checked);
                setConfirmError("");
              }}
              disabled={busy || confirming}
            />
            <span>我确认资料来源真实、可追溯</span>
          </label>
          <label className="wz-check-line">
            <input
              type="checkbox"
              checked={confirmedUsage}
              onChange={(event) => {
                setConfirmedUsage(event.target.checked);
                setConfirmError("");
              }}
              disabled={busy || confirming}
            />
            <span>我确认已获得本次创作与投放场景的使用授权</span>
          </label>
          {needsInternal ? (
            <label className="wz-check-line">
              <input
                type="checkbox"
                checked={confirmedInternal}
                onChange={(event) => {
                  setConfirmedInternal(event.target.checked);
                  setConfirmError("");
                }}
                disabled={busy || confirming}
              />
              <span>我确认内部资料允许用于本次创作及所选投放场景</span>
            </label>
          ) : null}
          <span
            className={`wz-compliance-status ${confirmedCurrent ? "is-ok" : allChecked ? "is-busy" : ""}`}
            role="status"
          >
            {confirmedCurrent
              ? "资料使用已确认，可自动进行预审"
              : confirming
                ? "正在记录确认…"
                : allChecked
                  ? "确认未完成，请重试"
                  : "确认后将在第三步自动预审"}
          </span>
          {confirmError ? (
            <div className="wz-field-error" role="alert">
              <span>{confirmError}</span>
              <button
                type="button"
                className="wz-link-btn"
                onClick={() => {
                  lastSentRef.current = "";
                  setConfirmError("");
                  setRetryTick((value) => value + 1);
                }}
                disabled={busy || confirming}
              >
                重试确认
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {specOpen ? (
        <Modal
          title="资料使用规范"
          onClose={() => setSpecOpen(false)}
          className="wz-spec-dialog"
        >
          <div className="wz-spec-content">
            {REFERENCE_COMPLIANCE_DETAILS.map((item: string) => (
              <p key={item}>{item}</p>
            ))}
            <p className="wz-spec-version">当前规范版本：{REFERENCE_COMPLIANCE_SPEC_VERSION}</p>
            <div className="wz-dialog-actions">
              <button
                type="button"
                className="wz-btn wz-btn-secondary"
                onClick={() => setSpecOpen(false)}
              >
                知道了
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
