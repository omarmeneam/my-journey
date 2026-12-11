// The only script of the video window. It frames the privacy-friendly embed for one validated video id. The window has no
// access to the app: its label matches no capability, and this page never touches the Tauri bridge.
(function () {
  var id = new URLSearchParams(location.search).get("v") || "";
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
    document.getElementById("msg").hidden = false;
    return;
  }
  var f = document.createElement("iframe");
  f.id = "player";
  f.src = "https://www.youtube-nocookie.com/embed/" + id + "?rel=0";
  f.title = "Video lesson";
  f.allow = "autoplay; encrypted-media; fullscreen";
  f.referrerPolicy = "strict-origin-when-cross-origin";
  f.allowFullscreen = true;
  document.body.appendChild(f);
})();
