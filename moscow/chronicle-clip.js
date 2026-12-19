"use strict";
(() => {
  const origin = "https://rutube.ru";
  const load = document.getElementById("load-film");
  const restart = document.getElementById("restart-film");
  const slot = document.getElementById("film-slot");
  const status = document.getElementById("film-status");
  if (!load || !restart || !slot || !status) return;
  const config = slot.dataset || {};
  const video = config.video || "6ffc770cd597f93d5e08cdc9b8d21c87";
  const start = Number(config.start ?? 63), end = Number(config.end ?? 67.2);
  if (!/^[a-f0-9]{32}$/.test(video) || !Number.isInteger(start) || !Number.isFinite(end) ||
      start < 0 || end <= start || end - start > 120) return;
  const at = String(Math.floor(start / 60)).padStart(2, "0") + ":" + String(start % 60).padStart(2, "0");
  let frame = null, reached = false;
  function show() {
    frame = document.createElement("iframe");
    frame.title = config.title || "Княгиня милосердия: архивные кадры Марфо-Мариинской обители";
    frame.allowFullscreen = true;
    frame.src = origin + "/play/embed/" + video + "/?t=" + start + (config.end ? "&stopTime=" + Math.floor(end) : "");
    slot.replaceChildren(frame);
    reached = false;
    load.hidden = true;
    restart.hidden = false;
    status.textContent = "Плеер открыт с " + at + ". Нажмите ▶ на видео.";
    frame.focus();
  }
  load.addEventListener("click", show);
  restart.addEventListener("click", show);
  window.addEventListener("message", event => {
    if (event.origin !== origin || !frame || event.source !== frame.contentWindow) return;
    let message;
    try { message = typeof event.data === "string" ? JSON.parse(event.data) : event.data; }
    catch { return; }
    if (message?.type !== "player:currentTime" || reached) return;
    const time = message.data?.time;
    if (typeof time !== "number" || !Number.isFinite(time) || time < end) return;
    reached = true;
    frame.contentWindow.postMessage(JSON.stringify({type:"player:pause",data:{}}), origin);
    status.textContent = "Выбранный эпизод закончился. Можно вернуться к его началу.";
  });
})();
