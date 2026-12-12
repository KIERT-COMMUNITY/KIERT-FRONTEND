// src/app/core/services/solicitud.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/**
 * DTO que devuelve el backend en:
 *   GET /api/solicitudes/pendientes
 *   GET /api/solicitudes/enviadas
 *
 * Formato:
 * {
 *   "id": 1,
 *   "usuarioId": 30001,
 *   "nombreUsuario": "adrian_aguila",
 *   "fotoPerfilUrl": "...",
 *   "estado": "PENDIENTE",
 *   "fechaSolicitud": "2026-12-12T17:49:44Z"
 * }
 *
 * - En RECIBIDAS: usuarioId/nombreUsuario/fotoPerfilUrl = EMISOR
 * - En ENVIADAS:  usuarioId/nombreUsuario/fotoPerfilUrl = RECEPTOR
 */
export interface SolicitudContacto {
  id: number;
  usuarioId: number;
  nombreUsuario: string;
  fotoPerfilUrl?: string | null;
  estado: 'PENDIENTE' | 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA';
  mensaje?: string | null;
  fechaSolicitud: string;
  fechaRespuesta?: string | null;
}

@Injectable({ providedIn: 'root' })
export class SolicitudService {
  private http = inject(HttpClient);

  /** Endpoint canónico del SolicitudController. */
  private apiUrl = `${environment.apiUrl}/solicitudes`;

  // ============================================================
  // LISTAR
  // ============================================================

  /** Solicitudes pendientes que YO he recibido. */
  listarPendientesRecibidas(): Observable<SolicitudContacto[]> {
    return this.http.get<SolicitudContacto[]>(`${this.apiUrl}/pendientes`);
  }

  /** Solicitudes pendientes que YO he enviado. */
  listarPendientesEnviadas(): Observable<SolicitudContacto[]> {
    return this.http.get<SolicitudContacto[]>(`${this.apiUrl}/enviadas`);
  }

  // ============================================================
  // CREAR
  // ============================================================

  /** Enviar solicitud de contacto a otro usuario. */
  enviarSolicitud(usuarioId: number): Observable<SolicitudContacto> {
    return this.http.post<SolicitudContacto>(this.apiUrl, { usuarioId });
  }

  // ============================================================
  // ACCIONES
  // ============================================================

  /** Aceptar una solicitud (solo el receptor puede). */
  aceptar(id: number): Observable<{ mensaje: string }> {
    return this.http.post<{ mensaje: string }>(`${this.apiUrl}/${id}/aceptar`, {});
  }

  /** Rechazar una solicitud (solo el receptor puede). */
  rechazar(id: number): Observable<{ mensaje: string }> {
    return this.http.post<{ mensaje: string }>(`${this.apiUrl}/${id}/rechazar`, {});
  }

  /** Cancelar una solicitud enviada (solo el emisor puede). */
  cancelar(id: number): Observable<{ mensaje: string }> {
    return this.http.post<{ mensaje: string }>(`${this.apiUrl}/${id}/cancelar`, {});
  }

  // ============================================================
  // CONTADOR (badge)
  // ============================================================

  /** Contar pendientes recibidas. */
  contarPendientes(): Observable<{ total: number }> {
    return this.http.get<{ total: number }>(`${this.apiUrl}/pendientes/count`);
  }
}