// Shown over the online game when a game on this computer is found. It knows nothing of the page, nor the page of it.
(({ port, name }) => {
  document.getElementById("spacekase-offer")?.remove();
  const host = document.createElement("div");
  host.id = "spacekase-offer";
  host.style.cssText =
    "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const box = document.createElement("div");
  box.style.cssText =
    "display:flex;gap:10px;align-items:center;padding:8px 8px 8px 16px;border-radius:999px;border:1px solid #2a3750;background:#101828f2;color:#e8edf7;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px #000a";
  const button = (text, act, strong) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.style.cssText = `font:inherit;color:inherit;cursor:pointer;border:0;border-radius:999px;padding:6px 14px;background:${strong ? "#2563eb" : "transparent"}`;
    b.onclick = act;
    return b;
  };
  const away = () => host.remove();
  box.append(
    `Local game found: ${name}`,
    button("Switch", () => {
      away();
      location.href = `spacekase-go://local?port=${port}`;
    }, true),
    button("✕", away),
  );
  box.lastChild.ariaLabel = "Not now";
  root.append(box);
  (document.body ?? document.documentElement).append(host);
  setTimeout(away, 20000);
})
