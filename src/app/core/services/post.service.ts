// src/app/core/services/post.service.ts
import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Post, Comentario, Subtitulo } from '../models/post.model';

@Injectable({ providedIn: 'root' })
export class PostService {
  private readonly baseUrl = `${environment.apiUrl}/publicaciones`;

  constructor(private http: HttpClient) {}

  // ============================================================
  // FEED GENERAL
  // ============================================================
  listar(): Observable<Post[]> {
    return this.http.get<Post[]>(this.baseUrl);
  }

  // ============================================================
  // FEED POR INTERESES (NUEVO)
  // ============================================================
  /**
   * Feed ordenado por afinidad a los intereses del usuario logueado.
   * GET /publicaciones/feed?page=0&size=20
   * Devuelve un PageResponse con content[] + metadatos.
   */
  feed(page = 0, size = 20): Observable<{
    content: Post[];
    totalElements: number;
    totalPages: number;
    number: number;
    size: number;
  }> {
    const params = new HttpParams()
      .set('page', page)
      .set('size', size);

    return this.http.get<{
      content: Post[];
      totalElements: number;
      totalPages: number;
      number: number;
      size: number;
    }>(`${this.baseUrl}/feed`, { params });
  }

  // ============================================================
  // OBTENER / CREAR / ELIMINAR
  // ============================================================
  obtenerPorId(id: number): Observable<Post> {
    return this.http.get<Post>(`${this.baseUrl}/${id}`);
  }

  crear(formData: FormData, idempotencyKey?: string): Observable<Post> {
    // 1) Fallback categoría
    const categoria = formData.get('categoria');
    if (!categoria || typeof categoria !== 'string' || categoria.trim() === '') {
      if (typeof console !== 'undefined') {
        console.warn('Categoría vacía, usando "otro" por defecto');
      }
      formData.set('categoria', 'otro');
    }

    // 2) Fallback esAnonimo
    if (formData.get('esAnonimo') === null) {
      formData.set('esAnonimo', 'false');
    }

    // 3) Fallback esSensible
    if (formData.get('esSensible') === null) {
      formData.set('esSensible', 'false');
    }

    // 4) Si esSensible=true y no hay motivo, mandar "otro"
    const esSensible = formData.get('esSensible') === 'true';
    const motivo = formData.get('motivoSensibilidad');
    if (esSensible && (!motivo || (typeof motivo === 'string' && motivo.trim() === ''))) {
      formData.set('motivoSensibilidad', 'otro');
    }

    // 5) Si NO es sensible, eliminar motivo para no viajar basura
    if (!esSensible) {
      formData.delete('motivoSensibilidad');
    }

    if (typeof console !== 'undefined') {
      console.log('PostService.crear →', {
        categoria: formData.get('categoria'),
        esAnonimo: formData.get('esAnonimo'),
        esSensible: formData.get('esSensible'),
        motivo: formData.get('motivoSensibilidad'),
      });
    }

    let headers = new HttpHeaders();
    if (idempotencyKey) {
      headers = headers.set('X-Idempotency-Key', idempotencyKey);
    }

    return this.http.post<Post>(this.baseUrl, formData, { headers });
  }

  eliminar(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  // ============================================================
  // COMENTARIOS
  // ============================================================
  listarComentarios(postId: number): Observable<Comentario[]> {
    return this.http.get<Comentario[]>(`${this.baseUrl}/${postId}/comentarios`);
  }

  comentar(postId: number, contenido: string): Observable<Comentario> {
    return this.http.post<Comentario>(`${this.baseUrl}/${postId}/comentarios`, { contenido });
  }

  // ============================================================
  // SUBTÍTULOS
  // ============================================================
  subirSubtitulo(
    adjuntoId: number,
    archivo: File,
    idioma: string,
    etiqueta: string,
    porDefecto: boolean = false
  ): Observable<Subtitulo> {
    const formData = new FormData();
    formData.append('archivo', archivo);
    formData.append('idioma', idioma);
    formData.append('etiqueta', etiqueta);
    formData.append('porDefecto', String(porDefecto));

    return this.http.post<Subtitulo>(
      `${this.baseUrl}/adjuntos/${adjuntoId}/subtitulos`,
      formData
    );
  }

  listarSubtitulos(adjuntoId: number): Observable<Subtitulo[]> {
    return this.http.get<Subtitulo[]>(
      `${this.baseUrl}/adjuntos/${adjuntoId}/subtitulos`
    );
  }

  eliminarSubtitulo(adjuntoId: number, subtituloId: number): Observable<void> {
    return this.http.delete<void>(
      `${this.baseUrl}/adjuntos/${adjuntoId}/subtitulos/${subtituloId}`
    );
  }

  generarSubtitulosAutomaticos(
    adjuntoId: number,
    idioma: string
  ): Observable<Subtitulo> {
    return this.http.post<Subtitulo>(
      `${this.baseUrl}/adjuntos/${adjuntoId}/subtitulos/auto`,
      { idioma }
    );
  }
}