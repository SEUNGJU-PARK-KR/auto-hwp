"use client";

import { ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useRef, type MouseEvent as ReactMouseEvent } from "react";
import type { ProviderDisclosure } from "@/lib/models/providerConsent";
import { siteHref } from "./site/paths";
import styles from "./DemoAiConsentDialog.module.css";

type ProviderTransmissionConsentDialogProps = {
  readonly disclosure: ProviderDisclosure | null;
  readonly onAccept: () => void;
  readonly onDecline: () => void;
};

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function ProviderTransmissionConsentDialog({ disclosure, onAccept, onDecline }: ProviderTransmissionConsentDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const open = disclosure !== null;

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acceptRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDecline();
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (root === null) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => !element.hasAttribute("disabled"));
      const first = items[0];
      const last = items.at(-1);
      if (first === undefined || last === undefined) return;
      const active = document.activeElement;
      if (!root.contains(active instanceof Node ? active : null)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      restoreRef.current?.focus();
      restoreRef.current = null;
    };
  }, [onDecline, open]);

  const onBackdrop = useCallback((event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) onDecline();
  }, [onDecline]);

  if (disclosure === null) return null;

  const sections = [disclosure.processor, disclosure.dataSent, disclosure.charges, disclosure.capabilities, disclosure.credentialLifetime];
  return (
    <div className={styles.backdrop} onMouseDown={onBackdrop} data-testid="provider-transmission-consent-backdrop">
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="provider-transmission-consent-title" aria-describedby="provider-transmission-consent-body" data-testid="provider-transmission-consent">
        <div className={styles.head}>
          <span className={styles.icon} aria-hidden><ShieldCheck size={16} /></span>
          <h2 className={styles.title} id="provider-transmission-consent-title">{disclosure.title}</h2>
          <button type="button" className={styles.close} onClick={onDecline} aria-label="닫기(전송하지 않음)" data-testid="provider-transmission-consent-close"><X size={15} /></button>
        </div>
        <div className={styles.body} id="provider-transmission-consent-body">
          {sections.map((section) => <p key={section}>{section}</p>)}
          <p>동의하지 않으면 이 요청은 전송하지 않습니다. 수동 편집과 내보내기는 계속 사용할 수 있습니다.</p>
        </div>
        <p className={styles.note}>동의 기록은 이 브라우저에 공급자와 동의 버전만 저장합니다. 모델 ID, 문서 내용, 로그인 정보는 저장하지 않습니다. <a href={siteHref("/privacy")}>전송·보유 범위 보기</a></p>
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onClick={onDecline} data-testid="provider-transmission-consent-decline">보내지 않음</button>
          <button ref={acceptRef} type="button" className={`${styles.btn} ${styles.primary}`} onClick={onAccept} data-testid="provider-transmission-consent-accept">동의하고 전송</button>
        </div>
      </div>
    </div>
  );
}
