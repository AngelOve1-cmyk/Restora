/*
  Cabeceras de seguridad y protección contra peticiones de otros sitios.
*/

// Cabeceras HTTP de seguridad para todas las respuestas
function cabecerasSeguridad(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Solo scripts, estilos y conexiones del propio servidor (sin código en línea)
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}

/*
  Las operaciones que modifican datos solo se aceptan desde la propia
  aplicación. Complementa a la cookie SameSite=Strict (defensa en
  profundidad contra CSRF): si el navegador indica que la petición viene
  de otro origen, se rechaza.
*/
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

function mismoOrigen(req, res, next) {
  if (METODOS_SEGUROS.has(req.method)) return next();

  const sitio = req.get('sec-fetch-site');
  if (sitio && sitio !== 'same-origin' && sitio !== 'none') {
    return res.status(403).json({ mensaje: 'Origen de la petición no permitido' });
  }
  const origen = req.get('origin');
  if (origen && origen !== `${req.protocol}://${req.get('host')}`) {
    return res.status(403).json({ mensaje: 'Origen de la petición no permitido' });
  }
  next();
}

module.exports = { cabecerasSeguridad, mismoOrigen };
