const LOADED_MARKER = "data-ah-dev-diagnostics";
const DIAGNOSTIC_SOURCES = [
  "https://unpkg.com/react-grab@0.1.50/dist/index.global.js",
  "https://unpkg.com/react-scan@0.5.7/dist/auto.global.js",
] as const;

const developmentDiagnosticsScript = `
(() => {
  const root = document.documentElement;
  const marker = "${LOADED_MARKER}";
  root.setAttribute(marker, "loading");
  Promise.all(${JSON.stringify(DIAGNOSTIC_SOURCES)}.map((source) => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = source;
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  }))).then(
    () => root.setAttribute(marker, "loaded"),
    () => root.setAttribute(marker, "failed"),
  );
})();
`;

export function DevelopmentDiagnostics(): React.ReactNode {
  if (process.env.NODE_ENV !== "development") {
    return null;
  }

  return <script dangerouslySetInnerHTML={{ __html: developmentDiagnosticsScript }} />;
}
