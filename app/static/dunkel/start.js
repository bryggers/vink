// Manche Systeme öffnen die beim Hinzufügen besuchte Seite statt der start_url.
if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) {
  location.replace(document.getElementById('start').href);
}
