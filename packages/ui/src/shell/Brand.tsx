export function Brand({ variant = "rail" }: { variant?: "rail" | "gate" }) {
  return (
    <div className={`brand brand-${variant}`}>
      <svg className="brand-mark" aria-hidden="true" viewBox="0 0 36 36" fill="none">
        <path d="M18 2 33 10.5v15L18 34 3 25.5v-15L18 2Z" fill="currentColor" />
        <path d="m9 20 9-9 9 9m-15-2v7h12v-7M18 20v5" stroke="var(--brand-cutout)"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>FenoCroft<small>DAEMON CONTROL</small></span>
    </div>
  );
}
