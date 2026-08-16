"use client";

import { useEffect, useState } from "react";
import type { ProviderId, ProviderStatus } from "@/lib/models/runtime/schemas";
import { clearBrowserSelection, readBrowserSelection, writeBrowserSelection } from "@/lib/models/browserSelection";
import { ModelsApiError, modelsApi } from "./modelsApi";
import { clearProvider, completeGuidedApproval, createModelsState, reconcileCatalog, stepAfterCopilot, updateProviderStatus, type ModelCatalogItem, type ModelsState, type ProviderControlState } from "./modelsState";
import styles from "./models.module.css";

type ProviderCardProps = {
  readonly title: string;
  readonly summary: string;
  readonly control: ProviderControlState;
  readonly children: React.ReactNode;
};

function assertNever(value: never): never {
  throw new TypeError(`Unknown state: ${JSON.stringify(value)}`);
}

function credentialLabel(status: ProviderStatus["credential"]): string {
  switch (status.state) {
    case "disconnected":
      return "연결 안 됨";
    case "connecting":
      return "연결 진행 중";
    case "connected":
      return "연결됨";
    case "error":
      return "연결 확인 필요";
    default:
      return assertNever(status);
  }
}

function availabilityLabel(status: ProviderStatus["availability"]): string {
  switch (status.state) {
    case "unknown":
      return "확인 전";
    case "checking":
      return "확인 중";
    case "available":
      return "사용 가능";
    case "unavailable":
      return status.reason === "runtime" ? "로컬 런타임을 찾지 못함" : status.reason === "network" ? "네트워크 확인 필요" : "정책으로 사용할 수 없음";
    case "denied":
      return status.reason === "entitlement" ? "구독 또는 권한 필요" : "조직 정책으로 제한됨";
    default:
      return assertNever(status);
  }
}

function statusTone(status: ProviderStatus["availability"]): "ok" | "warn" | "danger" | "muted" {
  switch (status.state) {
    case "available":
      return "ok";
    case "denied":
    case "unavailable":
      return "danger";
    case "checking":
      return "warn";
    case "unknown":
      return "muted";
    default:
      return assertNever(status);
  }
}

function modelDescription(model: ModelCatalogItem): string {
  const capabilities = [model.capabilities?.vision === true ? "이미지 입력" : "텍스트", model.capabilities?.webSearch === true ? "웹 검색" : null].filter((value): value is string => value !== null);
  const pricing = model.pricing === undefined ? null : Object.entries(model.pricing).slice(0, 2).map(([kind, value]) => `${kind} ${value}`).join(" · ");
  return [capabilities.join(" · "), `${model.contextWindow.toLocaleString("ko-KR")} 토큰`, model.zdr === true ? "ZDR 표시" : null, pricing].filter((value): value is string => value !== null).join(" · ");
}

export function ProviderCard({ title, summary, control, children }: ProviderCardProps) {
  return (
    <section className={styles.providerCard} aria-label={title}>
      <div className={styles.providerHead}>
        <div>
          <h2>{title}</h2>
          <p>{summary}</p>
        </div>
        <div className={styles.statusRows} aria-label={`${title} 상태`}>
          <span><b>자격 증명</b><i className={styles.muted}>{credentialLabel(control.status.credential)}</i></span>
          <span><b>사용 가능성</b><i className={styles[statusTone(control.status.availability)]}>{availabilityLabel(control.status.availability)}</i></span>
        </div>
      </div>
      {children}
    </section>
  );
}

function ModelPicker({ provider, models, selection, disabled, onSelect }: { readonly provider: ProviderId; readonly models: readonly ModelCatalogItem[]; readonly selection: ModelsState["selection"]; readonly disabled: boolean; readonly onSelect: (provider: ProviderId, modelId: string) => void }) {
  const selected = selection?.provider === provider ? models.find((model) => model.id === selection.modelId) : undefined;
  return (
    <div className={styles.modelPicker}>
      <label htmlFor={`${provider}-model`}>사용할 모델</label>
      <select id={`${provider}-model`} value={selected?.id ?? ""} disabled={disabled || models.length === 0} onChange={(event) => onSelect(provider, event.target.value)}>
        <option value="">모델을 선택하세요</option>
        {models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
      </select>
      {selected === undefined ? <p className={styles.modelHint}>카탈로그에서 모델을 고르면 이 브라우저의 현재 로컬 세션에만 적용합니다.</p> : <p className={styles.modelHint}>{modelDescription(selected)}</p>}
    </div>
  );
}

function errorCode(error: unknown): string {
  if (error instanceof ModelsApiError) return error.code;
  return "runtime_failed";
}

function providerName(provider: ProviderId): string {
  return provider === "copilot" ? "GitHub Copilot" : provider === "openrouter" ? "OpenRouter" : "ChatGPT/Codex";
}

function isAborted(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function ModelsClient({ staticDisabled }: { readonly staticDisabled: boolean }) {
  const [state, setState] = useState<ModelsState>(() => createModelsState());
  const [deviceCode, setDeviceCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<ProviderId | null>(null);

  const loadCatalog = async (provider: ProviderId, signal?: AbortSignal): Promise<void> => {
    const [models, selection] = await Promise.all([modelsApi.catalog(provider, signal), modelsApi.currentSelection(signal)]);
    if (signal?.aborted) return;
    setState((previous) => {
      const reconciled = reconcileCatalog({ ...previous, selection }, provider, models);
      if (provider === "copilot") return reconciled;
      return updateProviderStatus(reconciled, provider, { provider, credential: { state: "connected" }, availability: { state: "available" } });
    });
  };

  const markCatalogFailure = (provider: ProviderId, error: unknown): void => {
    if (isAborted(error)) return;
    const code = errorCode(error);
    setState((previous) => updateProviderStatus(previous, provider, {
      provider,
      credential: { state: code === "provider_auth_required" || code === "session_missing" ? "disconnected" : "error" },
      availability: code === "provider_auth_required" || code === "session_missing" ? { state: "unknown" } : { state: "unavailable", reason: "network" },
    }));
    if (code !== "provider_auth_required" && code !== "session_missing") setNotice(`${providerName(provider)} 카탈로그를 불러오지 못했습니다: ${code}`);
  };

  useEffect(() => {
    if (staticDisabled) return;
    const controller = new AbortController();
    const returnedFromOpenRouter = new URLSearchParams(window.location.search).get("openrouter") === "connected";
    if (returnedFromOpenRouter) window.history.replaceState(null, "", window.location.pathname);
    void (async () => {
      const copilot = modelsApi.copilotStatus(controller.signal).then(async (status) => {
        if (!controller.signal.aborted) setState((previous) => stepAfterCopilot(previous, status));
        if (status.credential.state === "connected") await loadCatalog("copilot", controller.signal);
      }).catch((error: unknown) => {
        if (!isAborted(error) && errorCode(error) !== "session_missing") setNotice(`GitHub Copilot 상태를 불러오지 못했습니다: ${errorCode(error)}`);
      });
      const openRouter = loadCatalog("openrouter", controller.signal).catch((error: unknown) => markCatalogFailure("openrouter", error));
      const codex = loadCatalog("codex", controller.signal).catch((error: unknown) => markCatalogFailure("codex", error));
      await Promise.all([copilot, openRouter, codex]);
      if (returnedFromOpenRouter && !controller.signal.aborted) setState((previous) => completeGuidedApproval(previous));
    })();
    return () => controller.abort();
  }, [staticDisabled]);

  const run = async (provider: ProviderId, action: () => Promise<void>): Promise<void> => {
    setBusy(provider);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      if (!isAborted(error)) setNotice(`${providerName(provider)} 작업을 완료하지 못했습니다: ${errorCode(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const connectCopilot = async (): Promise<void> => run("copilot", async () => {
    const device = await modelsApi.connectCopilot();
    setDeviceCode(device.userCode);
    setState((previous) => updateProviderStatus({ ...previous, guidedStep: "copilot" }, "copilot", { provider: "copilot", credential: { state: "connecting" }, availability: { state: "checking" } }));
  });

  const refreshCopilot = async (): Promise<void> => run("copilot", async () => {
    const status = await modelsApi.copilotStatus();
    setDeviceCode(null);
    setState((previous) => stepAfterCopilot(previous, status));
    if (status.availability.state === "available") await loadCatalog("copilot");
  });

  const loginCodex = async (): Promise<void> => run("codex", async () => {
    const status = await modelsApi.codexLogin();
    setState((previous) => updateProviderStatus(previous, "codex", status));
    await loadCatalog("codex");
  });

  const selectModel = (provider: ProviderId, modelId: string): void => {
    if (modelId === "") return;
    void run(provider, async () => {
      const selection = await modelsApi.selection({ version: 1, provider, modelId });
      writeBrowserSelection(window.localStorage, selection);
      setState((previous) => ({ ...previous, selection }));
    });
  };

  const disconnect = (provider: ProviderId): void => {
    void run(provider, async () => {
      await modelsApi.disconnect(provider);
      if (readBrowserSelection(window.localStorage)?.provider === provider) clearBrowserSelection(window.localStorage);
      setDeviceCode(null);
      setState((previous) => clearProvider(previous, provider));
    });
  };

  if (staticDisabled) {
    return <div className={styles.staticNotice} role="status"><b>정적 배포에서는 로컬 모델 제어를 사용할 수 없습니다.</b><p>이 화면은 연결 상태와 카탈로그를 꾸며내지 않습니다. 데스크톱 또는 loopback 로컬 실행에서 다시 열어 주세요.</p></div>;
  }

  return (
    <div className={styles.controls}>
      <p className={styles.live} aria-live="polite">{notice ?? (busy === null ? "로컬 세션 준비됨" : "로컬 연결 작업 진행 중")}</p>
      <section className={styles.guide} aria-labelledby="guided-title">
        <div>
          <p className={styles.eyebrow}>GUIDED START · TWO INDEPENDENT APPROVALS</p>
          <h2 id="guided-title">GitHub Copilot과 OpenRouter를 각각 승인합니다</h2>
          <p>한 번의 시작은 순서만 안내합니다. GitHub Copilot의 기기 승인은 OpenRouter 승인이 아니며, Copilot 정책 또는 구독 제한이 있어도 OpenRouter 단계는 계속할 수 있습니다.</p>
        </div>
        <div className={styles.guideActions}>
          <button type="button" className={styles.primary} disabled={busy !== null} onClick={() => void connectCopilot()}>{state.guidedStep === "ready" ? "두 연결 시작" : "GitHub Copilot 다시 연결"}</button>
          {state.guidedStep === "openrouter" || state.guidedStep === "copilot" ? <form action="/api/models/openrouter/connect" method="post" onSubmit={() => setNotice("OpenRouter의 별도 승인을 시작합니다.")}><button type="submit" className={styles.secondary} disabled={busy !== null}>OpenRouter 승인 계속</button></form> : null}
        </div>
        {state.guidedStep === "complete" ? <p className={styles.guideComplete}>두 서비스의 승인은 독립적으로 확인되었습니다. 아래 카드에서 모델을 선택하거나 다시 연결할 수 있습니다.</p> : null}
        {deviceCode === null ? null : <div className={styles.device}><b>GitHub 기기 코드</b><code>{deviceCode}</code><span>GitHub 기기 로그인 페이지에서 이 짧은 코드를 확인한 뒤, 아래에서 상태를 다시 확인하세요.</span></div>}
        {state.guidedStep === "copilot" ? <button type="button" className={styles.textButton} disabled={busy !== null} onClick={() => void refreshCopilot()}>Copilot 상태 다시 확인</button> : null}
      </section>

      <ProviderCard title="GitHub Copilot" summary="기기 승인을 마친 Copilot 구독·조직 정책과 카탈로그를 별도로 확인합니다." control={state.copilot}>
        <div className={styles.cardActions}>
          <button type="button" className={styles.secondary} disabled={busy !== null} onClick={() => void connectCopilot()}>연결 또는 재시도</button>
          <button type="button" className={styles.secondary} disabled={busy !== null} onClick={() => void refreshCopilot()}>상태·카탈로그 새로고침</button>
          <button type="button" className={styles.textButton} disabled={busy !== null || state.copilot.status.credential.state === "disconnected"} onClick={() => disconnect("copilot")}>취소 또는 연결 해제</button>
        </div>
        <ModelPicker provider="copilot" models={state.copilot.models} selection={state.selection} disabled={busy !== null} onSelect={selectModel} />
      </ProviderCard>

      <ProviderCard title="OpenRouter" summary="OpenRouter는 자신의 OAuth PKCE 승인과 키를 별도로 발급합니다." control={state.openrouter}>
        <p className={styles.providerNote}>OpenRouter에서 GitHub를 로그인 수단으로 선택할 수는 있지만, OpenRouter가 AutoHwp를 위해 별도의 키를 발급합니다. AutoHwp는 어떤 OpenRouter 정체성도 확인하거나 증명하지 않습니다.</p>
        <div className={styles.cardActions}>
          <form action="/api/models/openrouter/connect" method="post" onSubmit={() => setNotice("OpenRouter의 별도 승인을 시작합니다.")}><button type="submit" className={styles.secondary} disabled={busy !== null}>OpenRouter 별도 승인</button></form>
          <button type="button" className={styles.secondary} disabled={busy !== null} onClick={() => void run("openrouter", () => loadCatalog("openrouter"))}>카탈로그 새로고침</button>
          <button type="button" className={styles.textButton} disabled={busy !== null || state.openrouter.status.credential.state === "disconnected"} onClick={() => disconnect("openrouter")}>로컬 연결 해제</button>
        </div>
        <ModelPicker provider="openrouter" models={state.openrouter.models} selection={state.selection} disabled={busy !== null} onSelect={selectModel} />
      </ProviderCard>

      <ProviderCard title="ChatGPT / Codex" summary="기존 데스크톱 앱이나 브라우저 로그인과 분리된 AutoHwp 전용 로컬 Codex 로그인입니다." control={state.codex}>
        <div className={styles.cardActions}>
          <button type="button" className={styles.secondary} disabled={busy !== null} onClick={() => void loginCodex()}>새 Codex 로그인</button>
          <button type="button" className={styles.secondary} disabled={busy !== null} onClick={() => void run("codex", () => loadCatalog("codex"))}>카탈로그 새로고침</button>
          <button type="button" className={styles.textButton} disabled={busy !== null || state.codex.status.credential.state === "disconnected"} onClick={() => disconnect("codex")}>AutoHwp 로그인 해제</button>
        </div>
        <ModelPicker provider="codex" models={state.codex.models} selection={state.selection} disabled={busy !== null} onSelect={selectModel} />
      </ProviderCard>
    </div>
  );
}
