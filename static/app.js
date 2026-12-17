const $ = (id) => document.getElementById(id);
const languagePicker = $("dashboardLanguage");
const rotationPicker = $("cameraRotation");
const localizedText = new Map();
const emptyHistoryRow = $("emptyHistory").parentElement;
const staticText = Array.from(document.querySelectorAll("[data-i18n]"), element =>
  element.dataset.i18n.split(" ").map(attribute => {
    if (attribute === "html") return [element, "innerHTML", element.innerHTML];
    if (!attribute) return [element, "textContent", element.textContent];
    return [element, attribute, element.getAttribute(attribute)];
  })
).flat();
let dashboardLanguage = "en";

function translate(message, values = {}) {
  const template = dashboardLanguage === "ar" && Object.hasOwn(arabic, message) ? arabic[message] : message;
  return template.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? values[key] : match);
}

function setText(id, message, values) {
  localizedText.set(id, [message, values]);
  const element = id === "emptyHistory" ? emptyHistoryRow.firstElementChild : $(id);
  element.textContent = translate(message, values);
}

function setLanguage(value) {
  dashboardLanguage = value === "ar" ? "ar" : "en";
  document.documentElement.lang = dashboardLanguage;
  document.documentElement.dir = dashboardLanguage === "ar" ? "rtl" : "ltr";
  languagePicker.value = dashboardLanguage;
  for (const [element, property, english] of staticText) {
    if (property === "textContent" || property === "innerHTML") {
      element[property] = translate(english);
    } else {
      element.setAttribute(property, translate(english));
    }
  }
  for (const [id, [message, values]] of localizedText) setText(id, message, values);
}

let connected = false;
let cameraRevision = 0;
let detectTimer = null;
let detectBusy = false;
let detections = [];
let selectedObject = null;
let lastPayload = null;
let toastTimer = null;

async function api(path, options = {}) {
  const response = await fetch(path, {
    cache: "no-store",
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data.detail === "string" ? data.detail : data.message;
    if (detail) throw new Error(detail);
    throw Object.assign(new Error("Request failed ({status})."), { values: { status: response.status } });
  }
  return data;
}

function toast(message, values) {
  setText("toast", message, values);
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 3200);
}

function setMessage(message, busy = false, values) {
  setText("messageLine", message, values);
  $("activityBar").style.width = busy ? "65%" : "0%";
  if (busy) setTimeout(() => { if ($("activityBar").style.width === "65%") $("activityBar").style.width = "88%"; }, 400);
}

function setConnected(value) {
  connected = value;
  $("connectionPill").classList.toggle("connected", value);
  const message = value ? "Camera connected" : "Camera not connected";
  setText("connectionText", message);
  setText("footerStatus", message);
  $("footerDot").classList.toggle("connected", value);
  $("connectBtn").disabled = value;
  $("disconnectBtn").disabled = !value;
  $("analyzeBtn").disabled = !value;
  $("cameraPlaceholder").classList.toggle("hidden", value);
  $("cameraStream").classList.toggle("visible", value);
  if (value) {
    $("cameraStream").src = `/api/camera/stream.mjpg?t=${Date.now()}`;
  } else {
    cameraRevision++;
    stopAutoDetection();
    $("cameraStream").removeAttribute("src");
    lastPayload = null;
    clearOverlay();
    renderObjects([]);
    $("autoDetect").checked = false;
  }
}

async function refreshStatus() {
  try {
    const data = await api("/api/status");
    if (data.camera.connected !== connected) {
      setConnected(data.camera.connected);
      if (connected) startAutoDetection();
    }
    setText("cameraMeta", connected ? `${data.camera.width} × ${data.camera.height} · ${data.camera.source}` : "Waiting for camera");
    if (!rotationPicker.disabled && data.camera.rotation !== undefined) rotationPicker.value = data.camera.rotation;
    $("fpsValue").textContent = data.camera.fps ? data.camera.fps : "—";
    $("resolutionValue").textContent = data.camera.width ? `${data.camera.width} × ${data.camera.height}` : "—";
    $("modelValue").textContent = data.detector.model.split(/[\\/]/).pop();
    if (data.camera.error) setMessage(data.camera.error);
  } catch (error) {
    setMessage(error.message, false, error.values);
  }
}

async function connectCamera() {
  const url = $("cameraUrl").value.trim();
  if (!url) return toast("Enter a camera index or stream URL.");
  $("connectBtn").disabled = true;
  setMessage("Connecting to the camera…", true);
  try {
    const data = await api("/api/camera/connect", { method: "POST", body: JSON.stringify({ url }) });
    setConnected(true);
    setText("cameraMeta", `${data.camera.width} × ${data.camera.height} · ${data.camera.source}`);
    setMessage("Camera connected. You can now run AI detection.");
    $("autoDetect").checked = true;
    startAutoDetection();
    toast("Camera connected.");
  } catch (error) {
    setConnected(false);
    setMessage(error.message, false, error.values);
    toast(error.message, error.values);
  } finally {
    $("connectBtn").disabled = connected;
  }
}

async function disconnectCamera() {
  stopAutoDetection();
  try { await api("/api/camera/disconnect", { method: "POST", body: "{}" }); } catch (_) {}
  setConnected(false);
  setText("cameraMeta", "Waiting for camera");
  setMessage("Camera disconnected.");
}

async function changeCameraRotation() {
  rotationPicker.disabled = true;
  try {
    const degrees = Number(rotationPicker.value);
    await api("/api/camera/rotation", { method: "POST", body: JSON.stringify({ degrees }) });
    cameraRevision++;
    lastPayload = null;
    clearOverlay();
    renderObjects([]);
  } catch (error) {
    toast(error.message, error.values);
  } finally {
    rotationPicker.disabled = false;
    refreshStatus();
  }
}

function clearOverlay() {
  const canvas = $("overlay");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function drawOverlay(payload) {
  const canvas = $("overlay");
  const stage = $("cameraStage");
  const image = $("cameraStream");
  if (!image.naturalWidth || !image.naturalHeight) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.textAlign = "left";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const fw = payload.frame_width || image.naturalWidth;
  const fh = payload.frame_height || image.naturalHeight;
  const scale = Math.min(width / fw, height / fh);
  const offsetX = (width - fw * scale) / 2;
  const offsetY = (height - fh * scale) / 2;
  for (const item of payload.objects || []) {
    const [x1, y1, x2, y2] = item.box;
    const x = offsetX + x1 * scale;
    const y = offsetY + y1 * scale;
    const w = (x2 - x1) * scale;
    const h = (y2 - y1) * scale;
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#2878df";
    ctx.strokeRect(x, y, w, h);
    const label = `${item.name} ${(item.confidence * 100).toFixed(0)}%`;
    ctx.font = "600 12px Segoe UI, sans-serif";
    const tw = ctx.measureText(label).width;
    const labelY = Math.max(18, y - 5);
    ctx.fillStyle = "rgba(31, 91, 167, .94)";
    ctx.fillRect(x, labelY - 16, tw + 12, 20);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, x + 6, labelY - 2);
  }
}

function renderObjects(items) {
  const previousName = selectedObject?.name;
  detections = items || [];
  const holder = $("objectResults");
  holder.innerHTML = "";
  if (!detections.length) {
    holder.classList.add("hidden");
    $("emptyResult").classList.remove("hidden");
    selectedObject = null;
    return;
  }
  holder.classList.remove("hidden");
  $("emptyResult").classList.add("hidden");
  if (!selectedObject || !detections.some(x => x.name === selectedObject.name)) selectedObject = detections[0];
  if (selectedObject.name !== previousName) {
  }
  detections.forEach(item => {
    const button = document.createElement("button");
    button.className = "object-row" + (selectedObject && selectedObject.name === item.name ? " selected" : "");
    const name = document.createElement("b");
    name.textContent = item.name;
    const score = document.createElement("span");
    score.textContent = `${(item.confidence * 100).toFixed(1)}%`;
    button.append(name, score);
    button.addEventListener("click", () => {
      selectedObject = item;
      renderObjects(detections);
    });
    holder.appendChild(button);
  });
}

async function runDetection() {
  if (!connected || detectBusy) return;
  const revision = cameraRevision;
  detectBusy = true;
  setMessage("Analyzing the frame with AI…", true);
  try {
    const confidence = Number($("confidence")?.value || 0.35);
    const payload = await api(`/api/detect?confidence=${confidence}`, { method: "POST", body: "{}" });
    if (!connected || revision !== cameraRevision) return;
    lastPayload = payload;
    renderObjects(payload.objects);
    drawOverlay(payload);
    $("inferenceTime").textContent = `${payload.inference_ms} ms`;
    $("lastAnalysis").textContent = new Date().toLocaleTimeString();
    setMessage(payload.objects.length ? "Objects detected: {count}" : "No known objects were found in this frame.", false, { count: payload.objects.length });
  } catch (error) {
    setMessage(error.message, false, error.values);
  } finally {
    $("activityBar").style.width = "0%";
    detectBusy = false;
  }
}

function startAutoDetection() {
  stopAutoDetection();
  if (!connected || !$("autoDetect").checked) return;
  detectTimer = setInterval(runDetection, 1300);
  runDetection();
}

function stopAutoDetection() {
  if (detectTimer) clearInterval(detectTimer);
  detectTimer = null;
}

async function loadModel() {
  const path = $("modelPath").value.trim();
  try {
    const data = await api("/api/model", { method: "POST", body: JSON.stringify({ path }) });
    $("modelValue").textContent = path.split(/[\\/]/).pop();
    toast("Model set to {model}. It will load on the next detection.", { model: data.model });
  } catch (error) { toast(error.message, error.values); }
}

async function loadHistory() {
  try {
    const data = await api("/api/history");
    const rows = $("historyRows");
    rows.innerHTML = "";
    if (!data.items.length) {
      rows.appendChild(emptyHistoryRow);
      return;
    }
    data.items.forEach(item => {
      const tr = document.createElement("tr");
      [item.object_name, `${(item.confidence * 100).toFixed(1)}%`, item.model.split(/[\\/]/).pop(), item.detected_at.replace("T", " ")].forEach(value => {
        const td = document.createElement("td"); td.textContent = value; tr.appendChild(td);
      });
      rows.appendChild(tr);
    });
  } catch (error) { toast(error.message, error.values); }
}

function showView(name) {
  document.querySelectorAll(".view").forEach(view => view.classList.remove("active"));
  document.querySelectorAll(".nav-item[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === name));
  $(`view-${name}`).classList.add("active");
  if (name === "history") loadHistory();
}

function openHelp() { $("helpModal").classList.remove("hidden"); }
function closeHelp() { $("helpModal").classList.add("hidden"); }

for (const id of ["connectionText", "footerStatus", "cameraMeta", "messageLine", "emptyHistory"]) {
  setText(id, $(id).textContent);
}
try { setLanguage(localStorage.getItem("dashboardLanguage")); } catch { setLanguage("en"); }
languagePicker.addEventListener("change", () => {
  setLanguage(languagePicker.value);
  try { localStorage.setItem("dashboardLanguage", dashboardLanguage); } catch {}
});

$("connectBtn").addEventListener("click", connectCamera);
$("disconnectBtn").addEventListener("click", disconnectCamera);
rotationPicker.addEventListener("change", changeCameraRotation);
$("analyzeBtn").addEventListener("click", runDetection);
$("loadModelBtn").addEventListener("click", loadModel);
$("loadOpenImagesBtn").addEventListener("click", () => {
  $("modelPath").value = "models/yolov8n-oiv7.pt";
  loadModel();
});
$("autoDetect").addEventListener("change", () => $("autoDetect").checked ? startAutoDetection() : stopAutoDetection());
$("clearHistoryBtn").addEventListener("click", async () => {
  if (!confirm(translate("Clear all detection history?"))) return;
  try { await api("/api/history", { method: "DELETE" }); loadHistory(); toast("Detection history cleared."); } catch (error) { toast(error.message, error.values); }
});
$("openSettings").addEventListener("click", () => showView("settings"));
$("closeHelp").addEventListener("click", closeHelp);
$("helpModal").addEventListener("click", event => { if (event.target === $("helpModal")) closeHelp(); });
document.querySelectorAll(".nav-item[data-view]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
window.addEventListener("resize", () => { if (lastPayload) drawOverlay(lastPayload); });

// Show connection help on first visit; it does not block the dashboard.
setTimeout(openHelp, 700);
refreshStatus();
setInterval(refreshStatus, 4000);
