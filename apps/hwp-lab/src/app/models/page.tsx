import type { Metadata } from "next";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader } from "@/components/site/SiteHeader";
import { ModelsClient } from "./ModelsClient";
import styles from "./models.module.css";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Models",
  description: "GitHub Copilot, OpenRouter, ChatGPT/Codex의 로컬 모델 연결과 카탈로그 선택.",
  alternates: { canonical: "/models" },
};

export default function ModelsPage() {
  return (
    <div className={styles.page}>
      <SiteHeader current="models" />
      <main className={styles.main}>
        <p className={styles.kicker}>LOCAL MODEL CONTROL</p>
        <h1>내 계정의 모델을, 각각 따로 연결합니다</h1>
        <p className={styles.lede}>문서 내용은 선택한 로컬 런타임에만 전달됩니다. 연결과 해제는 이 AutoHwp 로컬 세션의 상태를 바꾸며, 전역 GitHub·Copilot 로그인이나 기존 Codex 앱 로그인은 삭제하지 않습니다.</p>
        <ModelsClient staticDisabled={process.env.NEXT_PUBLIC_DEMO === "1"} />
      </main>
      <SiteFooter />
    </div>
  );
}
