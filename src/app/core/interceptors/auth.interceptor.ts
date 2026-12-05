// src/app/core/interceptors/auth.interceptor.ts
import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { AdminAuthService } from '../services/admin-auth.service';
import { environment } from '../../../environments/environment';

const API_BASE = environment.apiUrl.replace(/\/$/, '');

function esUrlDeLaApi(url: string): boolean {
  return url.startsWith(API_BASE + '/') || url === API_BASE;
}

function esRutaAdmin(url: string): boolean {
  return esUrlDeLaApi(url) && url.startsWith(API_BASE + '/admin/');
}

function esRutaPresencia(url: string): boolean {
  return esUrlDeLaApi(url) && url.startsWith(API_BASE + '/presencia/');
}

const RUTAS_PUBLICAS = [
  '/auth/login',
  '/auth/registro',
  '/auth/verificar-cuenta',
  '/auth/reenviar-codigo',
  '/auth/recuperar',
  '/auth/reset-password',
  '/admin/auth/login',
  '/grupos/invitacion/'
];

/**
 * ✅ NUEVO: rutas secundarias. Un 401 aquí NO debe cerrar la sesión
 * (por ejemplo, consultar contactos mientras se busca un usuario).
 * Ajusta esta lista a los endpoints reales de tu backend.
 */
const RUTAS_SIN_LOGOUT = [
  '/chat/',
  '/contactos',
  '/notificaciones',
  '/presencia/'
];

function esRutaPublica(url: string): boolean {
  if (!esUrlDeLaApi(url)) return true;
  return RUTAS_PUBLICAS.some(r => url.startsWith(API_BASE + r));
}

function esRutaSinLogout(url: string): boolean {
  return RUTAS_SIN_LOGOUT.some(r => url.startsWith(API_BASE + r));
}

/** Evita varios logout seguidos cuando llegan varios 401 a la vez */
let cerrandoSesion = false;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const adminAuth = inject(AdminAuthService);

  if (!esUrlDeLaApi(req.url)) {
    return next(req);
  }

  if (esRutaPublica(req.url)) {
    return next(req);
  }

  const rutaAdmin = esRutaAdmin(req.url);
  const rutaPresencia = esRutaPresencia(req.url);

  let token: string | null = null;

  if (rutaAdmin) {
    token = adminAuth.getToken();
  } else if (rutaPresencia) {
    token = auth.obtenerTokenUsuario();
  } else {
    // ✅ CORREGIDO: en rutas de usuario se prioriza el token de usuario.
    // Antes se enviaba primero el de admin, y un token admin viejo daba 401.
    token = auth.obtenerToken() ?? adminAuth.getToken();
  }

  const cloned = token
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;

  return next(cloned).pipe(
    catchError((error) => {
      const debeCerrarSesion =
        error.status === 401 &&
        !!token &&
        !rutaPresencia &&
        !esRutaSinLogout(req.url) &&
        !cerrandoSesion;

      if (debeCerrarSesion) {
        cerrandoSesion = true;
        try {
          if (rutaAdmin) {
            adminAuth.logout();
          } else if (adminAuth.estaLogueado() && !auth.obtenerToken()) {
            adminAuth.logout();
          } else {
            auth.logout();
          }
        } finally {
          setTimeout(() => { cerrandoSesion = false; }, 1000);
        }
      }
      return throwError(() => error);
    })
  );
};