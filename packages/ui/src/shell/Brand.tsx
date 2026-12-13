export function Brand({ variant = "rail" }: { variant?: "rail" | "gate" }) {
  return (
    <div className={`brand brand-${variant}`}>
      <img className="brand-mark" src="/fenocroft.webp" width="36" height="36" alt="" />
      <span>FenoCroft<small>DAEMON CONTROL</small></span>
    </div>
  );
}
