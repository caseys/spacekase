// The app reads these addresses and goes there (src-tauri/src/lib.rs, "orders"). It tells this page what there is in its own.
const go = (order) => (location.href = `spacekase-go://${order}`);
const said = new URLSearchParams(location.search);
document.getElementById("why").hidden = !said.has("unreached");
document.getElementById("online").onclick = () => go("online");
for (const one of said.getAll("local")) {
  const [port, name] = [
    one.slice(0, one.indexOf(" ")),
    one.slice(one.indexOf(" ") + 1),
  ];
  const b = document.createElement("button");
  b.textContent = `${name} on this computer (port ${port})`;
  b.onclick = () => go(`local?port=${port}`);
  document.getElementById("local").append(b);
}
document.getElementById("other").onsubmit = (e) => {
  e.preventDefault();
  const at = document.getElementById("address").value.trim();
  if (at) go(`address?at=${encodeURIComponent(at)}`);
};
