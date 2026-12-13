import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Interes {
  categoriaSlug: string;
  peso: number;
}

export interface CategoriaPopular {
  categoria: string;
  total: number;
}

@Injectable({ providedIn: 'root' })
export class InteresService {
  private http = inject(HttpClient);
  private readonly api = environment.apiUrl;

  intereses = signal<Interes[]>([]);

  /** Lista los intereses actuales del usuario logueado */
  cargar(): Observable<Interes[]> {
    return this.http
      .get<Interes[]>(`${this.api}/usuarios/me/intereses`)
      .pipe(tap(lista => this.intereses.set(lista)));
  }

  /** Reemplaza toda la lista (PUT) */
  reemplazar(intereses: string[]): Observable<Interes[]> {
    return this.http
      .put<Interes[]>(`${this.api}/usuarios/me/intereses`, { intereses })
      .pipe(tap(lista => this.intereses.set(lista)));
  }

  /** Añade uno solo (POST) */
  agregar(interes: string): Observable<Interes> {
    const params = new HttpParams().set('interes', interes);
    return this.http.post<Interes>(`${this.api}/usuarios/me/intereses`, null, { params });
  }

  /** Quita uno solo (DELETE) */
  quitar(interes: string): Observable<void> {
    const params = new HttpParams().set('interes', interes);
    return this.http.delete<void>(`${this.api}/usuarios/me/intereses`, { params });
  }

  /** Categorías ya usadas en posts (para autocompletar, no requiere auth) */
  categoriasPopulares(limit = 50): Observable<CategoriaPopular[]> {
    const params = new HttpParams().set('limit', limit);
    return this.http.get<CategoriaPopular[]>(
      `${this.api}/categorias/populares`,
      { params }
    );
  }
}