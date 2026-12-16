"use strict";
const $ = (id) => document.getElementById(id);
const form = $("form"), err = $("err"), ok = $("ok"), admin = $("admin");
let busy = false;
let loaded = null; // valores al abrir: solo se manda lo que cambió (otro teléfono pudo editar lo demás)

async function load() {
  const res = await fetch("/api/live", { cache: "no-store" });
  if (res.status === 401) { location.replace("/entrar"); return; }
  const { cook } = await res.json();
  if (!cook) {
    $("none").hidden = false;
    form.hidden = true;
    $("zone").hidden = true;
    return;
  }
  loaded = { name: cook.name, target1: cook.target1, target2: cook.target2 };
  $("nombre").value = cook.name;
  $("obj1").value = cook.target1 ?? "";
  $("obj2").value = cook.target2 ?? "";
}

document.querySelectorAll(".chips").forEach((group) => {
  group.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    $(group.dataset.for).value = chip.dataset.v;
    group.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c === chip));
    group.querySelectorAll(".chip").forEach((c) => c.classList.toggle(group.dataset.p, c === chip));
  });
});
["obj1", "obj2"].forEach((id) => $(id).addEventListener("input", () => {
  document.querySelectorAll(`.chips[data-for="${id}"] .chip`).forEach((c) => c.classList.remove("on"));
}));

function target(id) {
  const raw = $(id).value.trim();
  if (raw === "") return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0 || v > 300) throw new Error(id);
  return v;
}

async function send(path, body) {
  err.textContent = ""; ok.textContent = "";
  if (!admin.value) { admin.setAttribute("aria-invalid", "true"); err.textContent = "Escribe la clave de administrador."; admin.focus(); return false; }
  busy = true;
  try {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: admin.value, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return true;
    if (data.error === "sesión") { location.replace("/entrar"); return false; }
    if (res.status === 401 || res.status === 429) {
      admin.setAttribute("aria-invalid", "true");
      err.textContent = data.wait > 0 ? `Clave incorrecta. Espera ${data.wait} s para intentar de nuevo.` : "Clave incorrecta.";
    } else if (res.status === 404) {
      err.textContent = "Ya no hay cocción activa.";
    } else {
      err.textContent = "No se pudo guardar. Revisa los valores.";
    }
  } catch {
    err.textContent = "Sin conexión. Revisa tu internet e intenta de nuevo.";
  } finally {
    busy = false;
  }
  return false;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  let t1, t2;
  try { t1 = target("obj1"); t2 = target("obj2"); }
  catch (bad) { err.textContent = "El objetivo debe estar entre 0 y 300 °C."; $(bad.message).focus(); return; }
  $("save").disabled = true;
  const changes = {};
  if ($("nombre").value.trim() !== loaded.name) changes.name = $("nombre").value;
  if (t1 !== loaded.target1) changes.target1 = t1;
  if (t2 !== loaded.target2) changes.target2 = t2;
  if (Object.keys(changes).length === 0) { $("save").disabled = false; ok.textContent = "No hay cambios que guardar."; return; }
  if (await send("/api/cook", changes)) {
    ok.textContent = ("target1" in changes || "target2" in changes) ? "Guardado. Los avisos del objetivo que cambiaste empiezan de nuevo." : "Guardado.";
    setTimeout(() => location.assign("/"), 1200);
  }
  $("save").disabled = false;
});
admin.addEventListener("input", () => admin.removeAttribute("aria-invalid"));

const dialog = $("confirm");
$("end").addEventListener("click", () => {
  if (!admin.value) { admin.setAttribute("aria-invalid", "true"); err.textContent = "Escribe primero la clave de administrador."; admin.focus(); return; }
  dialog.showModal();
});
$("end-no").addEventListener("click", () => dialog.close());
$("end-yes").addEventListener("click", async () => {
  dialog.close();
  if (await send("/api/cook/end", {})) location.assign("/");
});

load().catch(() => { err.textContent = "Sin conexión con el servidor."; });
