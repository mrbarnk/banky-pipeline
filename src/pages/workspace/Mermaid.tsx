import { useEffect, useId, useState } from 'react';

// Loaded lazily: mermaid is large. securityLevel "strict" sanitises labels and disables click handlers.
export default function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svg, setSvg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: document.documentElement.classList.contains('dark') ? 'dark' : 'neutral' });
        const { svg } = await mermaid.render(`m${id}${Date.now()}`, code);
        if (live) (setSvg(svg), setErr(''));
      } catch (e: any) {
        if (live) setErr(e?.message ?? 'Diagram could not be drawn');
      }
    })();
    return () => {
      live = false;
    };
  }, [code, id]);
  if (err) return <pre className="whitespace-pre-wrap rounded bg-surface p-2 font-mono text-xs text-muted">{code}{'\n\n'}⚠ {err}</pre>;
  return <div className="mermaid-host overflow-x-auto rounded border border-line bg-bg p-2" dangerouslySetInnerHTML={{ __html: svg }} />;
}
