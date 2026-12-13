export function capturePairingToken() {
  const { hash, pathname, search } = window.location;
  const fragment = new URLSearchParams(hash.slice(1));
  let token = fragment.get("token") ?? undefined;
  if (fragment.has("token")) {
    window.history.replaceState(window.history.state, "", `${pathname}${search}`);
  }
  return () => {
    const current = token;
    token = undefined;
    return current;
  };
}
