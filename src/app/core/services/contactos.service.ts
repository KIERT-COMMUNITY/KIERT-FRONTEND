// src/app/core/services/contactos.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Contacto {
  id: number;
  nombreUsuario: string;
  fotoPerfilUrl?: string | null;
  bio?: string | null;
  enLinea?: boolean;
  fechaContacto?: string | null;
}

@Injectable({ providedIn: 'root' })
export class ContactosService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/solicitudes`;

  listarContactos(): Observable<Contacto[]> {
    return this.http.get<Contacto[]>(`${this.apiUrl}/contactos`);
  }

  contarContactos(): Observable<{ total: number }> {
    return this.http.get<{ total: number }>(`${this.apiUrl}/contactos/count`);
  }

  eliminarContacto(usuarioId: number): Observable<{ mensaje: string }> {
    return this.http.delete<{ mensaje: string }>(`${this.apiUrl}/contactos/${usuarioId}`);
  }
}