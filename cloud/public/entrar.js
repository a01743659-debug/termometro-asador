"use strict";
const form = document.getElementById("form");
const pass = document.getElementById("pass");
const err = document.getElementById("err");
const go = document.getElementById("go");
let timer = null;

function lockFor(seconds) {
  clearInterval(timer);
  let left = seconds;
  go.disabled = true;
  const tick = () => {
    if (left <= 0) { clearInterval(timer); go.disabled = false; err.textContent = "Contraseña incorrecta. Ya puedes intentar de nuevo."; return; }
    err.textContent = `Contraseña incorrecta. Espera ${left} segundo${left === 1 ? "" : "s"} para intentar de nuevo.`;
    left -= 1;
  };
  tick();
  timer = setInterval(tick, 1000);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pass.value) { pass.setAttribute("aria-invalid", "true"); err.textContent = "Escribe la contraseña."; return; }
  go.disabled = true;
  err.textContent = "";
  try {
    const res = await fetch("/api/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: pass.value }),
    });
    if (res.ok) { location.replace("/"); return; }
    const body = await res.json().catch(() => ({}));
    pass.setAttribute("aria-invalid", "true");
    if (body.wait > 0) { lockFor(body.wait); return; }
    err.textContent = "Contraseña incorrecta.";
  } catch {
    err.textContent = "Sin conexión. Revisa tu internet e intenta de nuevo.";
  }
  go.disabled = false;
});
pass.addEventListener("input", () => pass.removeAttribute("aria-invalid"));
