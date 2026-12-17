import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, Palette, Search, X } from "lucide-react";
import { workspaces } from "./navigation";

export type CommandTarget = (typeof workspaces)[number]["to"] | "/settings/appearance";

const extraCommands = [
  {
    to: "/settings/appearance" as const,
    label: "Appearance & themes",
    description: "Switch color palettes, high-contrast modes, or import/export theme JSON",
    icon: Palette,
  },
];

export function CommandPalette({ navigate }: { navigate: (to: CommandTarget) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const commands = [...workspaces, ...extraCommands];
  const filtered = commands.filter(({ label, description }) =>
    `${label} ${description}`.toLowerCase().includes(query.toLowerCase().trim()));

  function changeOpen(next: boolean) {
    const element = dialog.current;
    if (!element) return;
    setOpen(next);
    if (next) {
      setQuery("");
      setPosition(0);
      if (!element.open) element.showModal();
      input.current?.focus();
    } else if (element.open) {
      element.close();
    }
  }

  useEffect(() => {
    function handleKey(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!event.repeat) changeOpen(!open);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open]);

  function choose(to: CommandTarget) {
    changeOpen(false);
    navigate(to);
  }

  function handleInputKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!filtered.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPosition((index) => (index + step + filtered.length) % filtered.length);
    }
    if (event.key === "Enter") {
      const command = filtered[position];
      if (command) choose(command.to);
    }
  }

  return (
    <>
      <button type="button" className="button command-trigger" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => changeOpen(true)}>
        <Search size={17} aria-hidden="true" /><span>Find a workspace</span>
        <kbd>⌘ / Ctrl K</kbd>
      </button>
      <dialog ref={dialog} onClose={() => setOpen(false)} className="dialog-content panel palette"
        aria-labelledby="palette-title" aria-describedby="palette-description">
          <h2 id="palette-title" className="sr-only">Find a workspace</h2>
          <p id="palette-description" className="sr-only">Type to filter or use the arrow keys and Enter to navigate.</p>
          <div className="palette-input">
            <Search size={20} aria-hidden="true" />
            <input ref={input} placeholder="Jump to a workspace…" aria-label="Search workspaces" value={query}
              onKeyDown={handleInputKey} onChange={(event) => { setQuery(event.target.value); setPosition(0); }} />
            <button type="button" className="button button-ghost icon-button" aria-label="Close command palette"
              onClick={() => changeOpen(false)}>
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          <div className="palette-results">
            {filtered.map(({ to, label, description, icon: Icon }, index) => (
              <button type="button" key={to} data-active={position === index} onClick={() => choose(to)}
                onPointerMove={() => setPosition(index)}>
                <Icon size={19} aria-hidden="true" />
                <span><strong>{label}</strong><small>{description}</small></span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            ))}
            {!filtered.length && <p className="muted">No matching workspaces.</p>}
          </div>
      </dialog>
    </>
  );
}
