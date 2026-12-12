// src/app/core/services/solicitud.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface SolicitudContacto {
  id: number;
  emisorId: number;
  emisorNombre: string;
  emisorFotoPerfilUrl?: string | null;
  receptorId: number;
  receptorNombre: string;
  receptorFotoPerfilUrl?: string | null;
  estado: 'PENDIENTE' | 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA';
  mensaje?: string | null;
  fechaSolicitud: string;
  fechaRespuesta?: string | null;
}

@Injectable({ providedIn: 'root' })
export class SolicitudService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/solicitudes`;

  /** Solicitudes pendientes que YO he recibido (para aceptar/rechazar). */
  listarPendientesRecibidas(): Observable<SolicitudContacto[]> {
    return this.http.get<SolicitudContacto[]>(`${this.apiUrl}/pendientes`);
  }

  /** Solicitudes pendientes que YO he enviado (para ver el estado). */
  listarPendientesEnviadas(): Observable<SolicitudContacto[]> {
    return this.http.get<SolicitudContacto[]>(`${this.apiUrl}/enviadas`);
  }

  /** Aceptar una solicitud (solo el receptor puede). */
  aceptar(id: number): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/aceptar`, {});
  }

  /** Rechazar una solicitud (solo el receptor puede). */
  rechazar(id: number): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/rechazar`, {});
  }

  /** Cancelar una solicitud enviada (solo el emisor puede). */
  cancelar(id: number): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/${id}/cancelar`, {});
  }

  /** Contar pendientes recibidas (para badge). */
  contarPendientes(): Observable<{ total: number }> {
    return this.http.get<{ total: number }>(`${this.apiUrl}/pendientes/count`);
  }
}