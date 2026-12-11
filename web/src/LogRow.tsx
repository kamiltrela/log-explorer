import { useState } from "react";
import type { Log } from "./api";

export function LogRow({ log, onService }: { log: Log; onService: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const time = new Date(log.ts);
  return (
    <li className={`row ${log.level}`}>
      <button type="button" className="line" onClick={() => setOpen(!open)} aria-expanded={open}>
        <time dateTime={time.toISOString()} title={time.toISOString()}>
          {time.toLocaleTimeString([], { hour12: false })}
        </time>
        <span className={`lvl ${log.level}`}>{log.level}</span>
        <span
          className="svc"
          role="link"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); onService(log.service); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onService(log.service); } }}
        >
          {log.service}
        </span>
        <span className="msg">{log.message}</span>
      </button>
      {open && <pre className="fields">{log.fields ? JSON.stringify(log.fields, null, 2) : log.message}</pre>}
    </li>
  );
}
