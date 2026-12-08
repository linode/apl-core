// Externalized from Dex's stock home.html so the page can run under a strict CSP
// (script-src 'self') without allowing 'unsafe-inline'.
;(function () {
  var groups = document.querySelector('.dex-groups')
  if (groups) {
    var syncFade = function () {
      var more = groups.scrollTop + groups.clientHeight < groups.scrollHeight - 1
      groups.classList.toggle('dex-groups--clipped', more)
    }
    syncFade()
    groups.addEventListener('scroll', syncFade, { passive: true })
    window.addEventListener('resize', syncFade, { passive: true })
  }

  // The server renders these in UTC; show them in the visitor's time zone.
  document.querySelectorAll('time[datetime]').forEach(function (el) {
    var date = new Date(el.getAttribute('datetime'))
    if (isNaN(date.getTime())) return
    el.textContent = date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  })
})()
