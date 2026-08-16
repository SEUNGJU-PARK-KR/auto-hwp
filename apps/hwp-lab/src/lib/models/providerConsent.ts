import { z } from "zod";
import type { ProviderId, Selection } from "./runtime/schemas";

const CONSENT_PREFIX = "auto-hwp:provider-transmission-consent";
const PROVIDER_CONSENT_VERSION = 1;

const ProviderConsentSchema = z.object({
  provider: z.enum(["copilot", "openrouter", "codex"]),
  version: z.number().int().positive(),
}).strict();

export type ProviderConsentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProviderDisclosure = {
  readonly provider: ProviderId;
  readonly version: number;
  readonly title: string;
  readonly processor: string;
  readonly dataSent: string;
  readonly charges: string;
  readonly capabilities: string;
  readonly credentialLifetime: string;
};

const DISCLOSURES = {
  openrouter: {
    provider: "openrouter",
    version: PROVIDER_CONSENT_VERSION,
    title: "OpenRouter로 문서 문맥 전송",
    processor: "처리자: OpenRouter와 OpenRouter가 선택한 모델 요청을 라우팅하는 원격 모델 제공자입니다.",
    dataSent: "전송 데이터: 입력한 지시문, 제한된 대화 기록, 표시된 문서 문맥과 표 내용, 선택한 범위, 요청에 포함한 첨부입니다.",
    charges: "비용: 선택한 모델과 라우트에 따라 OpenRouter 또는 모델 제공자의 사용 요금이 발생할 수 있습니다.",
    capabilities: "기능: 선택한 모델의 카탈로그 메타데이터에 따라 텍스트·이미지 입력과 웹 검색 지원 여부가 달라집니다. ZDR은 선택한 모델·라우트 메타데이터가 명시할 때만 판단할 수 있으며, 여기서 보장하지 않습니다.",
    credentialLifetime: "자격 증명: OpenRouter 승인으로 받은 키는 이 로컬 서버의 메모리 세션에만 두며 연결 해제나 서버 재시작 때 사라집니다. 원격 키 폐기는 OpenRouter에서 별도로 해야 합니다.",
  },
  copilot: {
    provider: "copilot",
    version: PROVIDER_CONSENT_VERSION,
    title: "GitHub Copilot으로 문서 문맥 전송",
    processor: "처리자: GitHub Copilot과 GitHub가 제공하는 원격 Copilot 모델 서비스입니다.",
    dataSent: "전송 데이터: 입력한 지시문, 제한된 대화 기록, 표시된 문서 문맥과 표 내용, 선택한 범위입니다. 이미지와 웹 검색 요청은 이 버전에서 전송 전에 거부합니다.",
    charges: "비용: GitHub Copilot 구독, 조직 정책 또는 사용 한도에 따라 사용 가능 여부와 별도 비용이 달라질 수 있습니다.",
    capabilities: "한계: 이 버전의 Copilot 편집은 텍스트 문맥만 지원하며 이미지 입력과 웹 검색은 지원하지 않습니다.",
    credentialLifetime: "자격 증명: Copilot 로그인은 로컬 Copilot 자격 증명 저장소를 사용합니다. AutoHwp 연결 해제는 이 앱의 세션·클라이언트만 해제하며 전역 GitHub 또는 Copilot 로그인을 삭제하지 않습니다.",
  },
  codex: {
    provider: "codex",
    version: PROVIDER_CONSENT_VERSION,
    title: "ChatGPT/Codex로 문서 문맥 전송",
    processor: "처리자: OpenAI의 ChatGPT/Codex 원격 서비스입니다.",
    dataSent: "전송 데이터: 입력한 지시문, 제한된 대화 기록, 표시된 문서 문맥과 표 내용, 선택한 범위입니다. 이미지와 웹 검색 요청은 이 버전에서 전송 전에 거부합니다.",
    charges: "비용: 사용 중인 ChatGPT/Codex 플랜, 계정 한도 또는 별도 사용 정책에 따라 비용이나 제한이 적용될 수 있습니다.",
    capabilities: "한계: 이 버전의 Codex 편집은 텍스트 문맥만 지원하며 이미지 입력과 웹 검색은 지원하지 않습니다.",
    credentialLifetime: "자격 증명: 로그인 정보는 기존 데스크톱 Codex와 분리된 AutoHwp 전용 로컬 CODEX_HOME에 남습니다. AutoHwp 로그인 해제는 그 격리된 로그인만 지웁니다.",
  },
} as const satisfies Record<ProviderId, ProviderDisclosure>;

export function providerDisclosure(provider: ProviderId, version = PROVIDER_CONSENT_VERSION): ProviderDisclosure {
  const disclosure = DISCLOSURES[provider];
  return { ...disclosure, version };
}

export function providerConsentStorageKey(provider: ProviderId): string {
  return `${CONSENT_PREFIX}:${provider}`;
}

function defaultStorage(): ProviderConsentStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function hasProviderTransmissionConsent(provider: ProviderId, version = PROVIDER_CONSENT_VERSION, storage: ProviderConsentStorage | null = defaultStorage()): boolean {
  try {
    const parsed = ProviderConsentSchema.safeParse(JSON.parse(storage?.getItem(providerConsentStorageKey(provider)) ?? "null"));
    return parsed.success && parsed.data.provider === provider && parsed.data.version === version;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

function grantProviderTransmissionConsent(provider: ProviderId, version: number, storage: ProviderConsentStorage | null): void {
  try {
    storage?.setItem(providerConsentStorageKey(provider), JSON.stringify({ provider, version }));
  } catch {
  }
}

export async function ensureProviderTransmissionConsent(
  selection: Selection,
  ask: (disclosure: ProviderDisclosure) => boolean | Promise<boolean>,
  storage: ProviderConsentStorage | null = defaultStorage(),
  version = PROVIDER_CONSENT_VERSION,
): Promise<boolean> {
  if (hasProviderTransmissionConsent(selection.provider, version, storage)) return true;
  if (!(await ask(providerDisclosure(selection.provider, version)))) return false;
  grantProviderTransmissionConsent(selection.provider, version, storage);
  return true;
}
