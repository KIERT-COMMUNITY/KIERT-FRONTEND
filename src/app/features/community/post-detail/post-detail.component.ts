// src/app/features/community/post-detail/post-detail.component.ts
import {
  Component, OnInit, OnDestroy, input, signal, computed, inject, isDevMode
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';

import { PostService } from '../../../core/services/post.service';
import { AuthService } from '../../../core/services/auth.service';
import { ReaccionService } from '../../../core/services/reaccion.service';
import { ComentarioService } from '../../../core/services/comentario.service';
import { PersonalizacionStore } from '../../../core/services/personalizacion-store.service';
import { CompartidoService } from '../../../core/services/compartido.service';
import { PostsOcultosService } from '../../../core/services/posts-ocultos.service';
import { Post, Comentario, Adjunto, Autor, Subtitulo } from '../../../core/models/post.model';
import { AvatarFrameComponent } from '../../../shared/components/avatar-frame/avatar-frame.component';
import { ReporteModalComponent } from '../../../shared/components/reporte-modal/reporte-modal.component';
import { CompartirModalComponent } from '../../../shared/components/compartir-modal/compartir-modal.component';
import { AvisoLoginComponent } from '../../../shared/components/aviso-login/aviso-login.component';
import {
  safeUrl, safeCssGradient, safeClassToken
} from '../../../shared/utils/url-sanitizer';

// ============================================================
// TIPOS AUXILIARES (FUERA de la clase)
// ============================================================
interface MultiMediaItem {
  id: number;
  tipo: 'imagen' | 'video';
  url: string | null | undefined;
  nombre: string;
  miniaturaUrl?: string | null | undefined;
  subtitulos?: Subtitulo[];
}

/** Tipo mínimo que comparten Adjunto y MultiMediaItem para subtítulos */
interface ConSubtitulos {
  id: number;
  subtitulos?: Subtitulo[];
}

@Component({
  selector: 'kiert-post-detail',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    CommonModule,
    RouterLink,
    AvatarFrameComponent,
    ReporteModalComponent,
    CompartirModalComponent,
    AvisoLoginComponent
  ],
  templateUrl: './post-detail.component.html',
  styleUrl: './post-detail.component.scss',
})
export class PostDetailComponent implements OnInit, OnDestroy {
  private postService = inject(PostService);
  private reaccionService = inject(ReaccionService);
  private comentarioService = inject(ComentarioService);
  private compartidoService = inject(CompartidoService);
  private postsOcultos = inject(PostsOcultosService);
  public authService = inject(AuthService);
  public personalizacionStore = inject(PersonalizacionStore);
  private fb = inject(FormBuilder);
  private router = inject(Router);

  id = input.required<string>();

  get postId(): number {
    return Number(this.id());
  }

  private readonly destroy$ = new Subject<void>();
  private timeouts = new Set<ReturnType<typeof setTimeout>>();

  post = signal<Post | undefined>(undefined);
  comentarios = signal<Comentario[]>([]);
  cargando = signal(true);
  enviandoComentario = signal(false);
  enviandoRespuesta = signal<number | null>(null);
  errorMsg = signal<string | null>(null);
  estaLogueado = signal<boolean>(false);

  mostrarMenuOcultar = signal(false);
  revelarSensible = signal(false);
  private readonly SENSIBLE_KEY = 'kiert.revelarSensible';

  mostrarConfirmEliminarComentario = signal(false);
  comentarioAEliminar = signal<number | null>(null);
  mostrarConfirmEliminarRespuesta = signal(false);
  respuestaAEliminar = signal<{ comentarioId: number; respuestaId: number } | null>(null);
  eliminandoComentario = signal(false);
  errorEliminacion = signal<string | null>(null);

  mostrarAvisoLogin = signal(false);
  mensajeAvisoLogin = signal<string>('Debes registrarte para interactuar con esta publicacion.');

  mostrarModalReporte = signal(false);
  tipoReporteActual = signal<'POST' | 'COMENTARIO' | 'RESPUESTA' | 'USUARIO'>('POST');
  datosReporte = signal<{
    postId?: number;
    comentarioId?: number;
    respuestaId?: number;
    usuarioReportadoId?: number;
  }>({});

  mostrarModalCompartir = signal(false);
  totalCompartidos = signal(0);

  subtitulosActivos = signal<{ [adjuntoId: number]: boolean }>({});
  idiomaSeleccionado = signal<{ [adjuntoId: number]: string }>({});
  subiendoSubtitulo = signal<number | null>(null);

  // ============================================================
  // CARRUSEL UNIFICADO (IMÁGENES + VIDEOS)
  // ============================================================
  indiceMediaActual = signal(0);
  private touchStartX = 0;
  private touchStartY = 0;
  private touchDeltaX = 0;
  private touchDeltaY = 0;
  private readonly SWIPE_THRESHOLD = 50;

  // Lightbox (visor de imagen flotante)
  lightboxAbierto = signal(false);
  lightboxUrl = signal<string | null>(null);
  lightboxAlt = signal<string>('');
  indiceLightbox = signal(0);

  reacciones = signal({
    likes: 0, loves: 0, haha: 0, wow: 0, sad: 0, angry: 0
  });

  userReactions = signal({
    like: false, love: false, haha: false, wow: false, sad: false, angry: false
  });

  formComentario = this.fb.group({
    contenido: ['', [
      Validators.required,
      Validators.minLength(2),
      Validators.maxLength(2000)
    ]],
  });

  formRespuesta = this.fb.group({
    contenido: ['', [
      Validators.required,
      Validators.minLength(2),
      Validators.maxLength(2000)
    ]],
  });

  temaClaseSeguro = computed<string>(() =>
    'tema-' + safeClassToken(this.personalizacionStore.temaId(), 'default')
  );

  fondoSeguro = computed<string>(() =>
    safeCssGradient(this.personalizacionStore.fondoGradiente())
  );

  // Listener global de teclado (ESC, flechas) — arrow function para conservar `this`
  private onKeyDownGlobal = (e: KeyboardEvent) => {
    // 1) Lightbox abierto → prioridad máxima
    if (this.lightboxAbierto()) {
      if (e.key === 'Escape') { this.cerrarLightbox(); return; }
      if (e.key === 'ArrowLeft') { this.lightboxAnterior(); return; }
      if (e.key === 'ArrowRight') { this.lightboxSiguiente(); return; }
    }

    // 2) ESC cierra modales (reporte, compartir, confirmaciones, menú, aviso)
    if (e.key === 'Escape') {
      if (this.mostrarModalReporte()) { this.cerrarModalReporte(); return; }
      if (this.mostrarModalCompartir()) { this.cerrarModalCompartir(); return; }
      if (this.mostrarConfirmEliminarComentario()) { this.cerrarConfirmEliminarComentario(); return; }
      if (this.mostrarConfirmEliminarRespuesta()) { this.cerrarConfirmEliminarRespuesta(); return; }
      if (this.mostrarAvisoLogin()) { this.cerrarAvisoLogin(); return; }
      if (this.mostrarMenuOcultar()) { this.cerrarMenuOcultar(); return; }
    }
  };

  ngOnInit(): void {
    this.estaLogueado.set(this.authService.isAuthenticated());
    const postId = Number(this.id());
    if (!postId || !Number.isFinite(postId) || !Number.isInteger(postId) || postId <= 0) {
      this.errorMsg.set('ID de publicacion invalido');
      this.cargando.set(false);
      return;
    }
    this.cargarPost(postId);
    this.cargarComentarios(postId);
    this.cargarReacciones(postId);
    this.cargarCompartidos(postId);

    document.addEventListener('keydown', this.onKeyDownGlobal);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.timeouts.forEach(t => clearTimeout(t));
    this.timeouts.clear();
    document.removeEventListener('keydown', this.onKeyDownGlobal);

    // Limpieza de estado visual
    document.body.style.overflow = '';
    this.mostrarModalReporte.set(false);
    this.mostrarModalCompartir.set(false);
    this.mostrarAvisoLogin.set(false);
    this.mostrarConfirmEliminarComentario.set(false);
    this.mostrarConfirmEliminarRespuesta.set(false);
    this.lightboxAbierto.set(false);
  }

  private safeTimeout(fn: () => void, ms: number): void {
    const id = setTimeout(() => { this.timeouts.delete(id); fn(); }, ms);
    this.timeouts.add(id);
  }

  toggleMenuOcultar(event: Event): void {
    event.stopPropagation();
    this.mostrarMenuOcultar.update(v => !v);
  }

  cerrarMenuOcultar(): void {
    this.mostrarMenuOcultar.set(false);
  }

  ocultarEstePost(motivo: 'sensible' | 'no-interesa' | 'otro', event: Event): void {
    event.stopPropagation();
    const postId = Number(this.id());
    if (!postId) return;

    this.postsOcultos.ocultar(postId, motivo);
    this.cerrarMenuOcultar();
    this.router.navigate(['/comunidad']);
  }

  getEtiquetaMotivo(): string {
    const motivo = this.post()?.motivoSensibilidad ?? 'otro';
    switch (motivo) {
      case 'nsfw':      return 'Contenido adulto (NSFW)';
      case 'violencia': return 'Violencia';
      case 'spoiler':   return 'Spoiler';
      case 'sangre':    return 'Sangre / gore';
      default:          return 'Contenido sensible';
    }
  }

  revelarPostSensible(): void {
    this.revelarSensible.set(true);
    const postId = Number(this.id());
    if (postId) this.marcarRevelado(postId);
  }

  ocultarPostSensible(): void {
    const postId = Number(this.id());
    if (postId) this.postsOcultos.ocultar(postId, 'sensible');
    this.router.navigate(['/comunidad']);
  }

  private yaRevelado(postId: number): boolean {
    try {
      const raw = sessionStorage.getItem(this.SENSIBLE_KEY);
      if (!raw) return false;
      const map = JSON.parse(raw) as Record<string, boolean>;
      return !!map[postId];
    } catch { return false; }
  }

  private marcarRevelado(postId: number): void {
    try {
      const raw = sessionStorage.getItem(this.SENSIBLE_KEY);
      const map = raw ? JSON.parse(raw) as Record<string, boolean> : {};
      map[postId] = true;
      sessionStorage.setItem(this.SENSIBLE_KEY, JSON.stringify(map));
    } catch { /* noop */ }
  }

  abrirAviso(mensaje: string): void {
    this.mensajeAvisoLogin.set(mensaje);
    this.mostrarAvisoLogin.set(true);
  }

  irALogin(): void {
    this.mostrarAvisoLogin.set(false);
    // Preserva la URL actual para volver tras login
    this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }

  cerrarAvisoLogin(): void {
    this.mostrarAvisoLogin.set(false);
  }

  getCategoriaFormateada(categoria: string): string {
    if (!categoria) return 'Sin categoria';
    const categoriaLimpia = categoria.replace(/-/g, ' ');
    return categoriaLimpia
      .split(' ')
      .map(palabra => palabra.charAt(0).toUpperCase() + palabra.slice(1))
      .join(' ');
  }

  getColorCategoria(categoria: string): string {
    if (!categoria) return '#8b98a5';
    const c = categoria.toLowerCase();
    if (c.includes('hacking') || c.includes('seguridad') || c.includes('ciber')) return '#ff6b6b';
    if (c.includes('ayuda') || c.includes('emergencia') || c.includes('socorro')) return '#feca57';
    if (c.includes('historia') || c.includes('experiencia') || c.includes('caso')) return '#55efc4';
    if (c.includes('programacion') || c.includes('codigo') || c.includes('desarrollo')) return '#0984e3';
    if (c.includes('redes') || c.includes('network') || c.includes('infraestructura')) return '#6c5ce7';
    if (c.includes('ia') || c.includes('inteligencia') || c.includes('machine')) return '#fd79a8';
    return '#2dd4bf';
  }

  getMarcoDelAutor(): string {
    return safeClassToken(this.post()?.autor?.marcoId, 'none');
  }

  esAutor(autor: Autor | null | undefined): boolean {
    if (!autor || autor.id === null || autor.id === undefined) return false;
    const usuario = this.authService.usuario();
    if (!usuario?.id) return false;
    return Number(usuario.id) === Number(autor.id);
  }

  getFotoAutor(url: string | null | undefined): string | null { return safeUrl(url); }
  getAdjuntoUrl(url: string | null | undefined): string | null { return safeUrl(url); }
  getAdjuntoPoster(url: string | null | undefined): string | null { return safeUrl(url); }
  getSubtituloUrl(url: string | null | undefined): string | null { return safeUrl(url); }
  getFotoComentario(url: string | null | undefined): string | null { return safeUrl(url); }
  getFotoRespuesta(url: string | null | undefined): string | null { return safeUrl(url); }

  cargarPost(postId: number): void {
    this.cargando.set(true);
    this.revelarSensible.set(this.yaRevelado(postId));

    this.postService.obtenerPorId(postId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.post.set(data);
          this.inicializarSubtitulos(data);
          this.indiceMediaActual.set(0);
          this.cargando.set(false);
        },
        error: (error) => {
          if (isDevMode()) console.error('Error al cargar post:', error);
          this.cargando.set(false);

          const status = error?.status;
          if (status === 404) {
            this.errorMsg.set('La publicacion no existe o fue eliminada');
          } else if (status === 403) {
            this.errorMsg.set('No tienes permiso para ver esta publicacion');
          } else if (status === 401) {
            this.errorMsg.set('Inicia sesion para ver esta publicacion');
          } else {
            this.errorMsg.set('Error al cargar la publicacion');
          }
        }
      });
  }

  private inicializarSubtitulos(post: Post): void {
    const activos: { [id: number]: boolean } = {};
    const idiomas: { [id: number]: string } = {};
    (post.adjuntos || [])
      .filter(a => this.esVideo(a))
      .forEach(video => {
        if (video.subtitulos && video.subtitulos.length > 0) {
          const porDefecto = video.subtitulos.find(s => s.porDefecto) || video.subtitulos[0];
          activos[video.id] = !!porDefecto.porDefecto;
          idiomas[video.id] = porDefecto.idioma;
        }
      });
    this.subtitulosActivos.set(activos);
    this.idiomaSeleccionado.set(idiomas);
  }

  cargarComentarios(postId: number): void {
    this.comentarioService.listarPorPost(postId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          const lista: Comentario[] = Array.isArray(data)
            ? data
            : data?.content ?? data?.data ?? data?.comentarios ?? [];

          const comentariosConUI = lista.map(c => ({
            ...c,
            respuestas: c.respuestas ?? [],
            totalRespuestas: c.totalRespuestas ?? 0,
            mostrandoRespuestas: false,
            mostrandoFormularioRespuesta: false,
            cargandoRespuestas: false,
            userReactions: c.userReactions || { like: false, love: false }
          }));

          this.comentarios.set(comentariosConUI);

          const total = data?.totalElements ?? data?.total ?? lista.length;
          this.post.update(p => p ? { ...p, totalComentarios: total } : p);
        },
        error: (err) => {
          if (isDevMode()) console.error('[cargarComentarios] ERROR:', err);
          // No mostrar error si es 401 y el usuario es invitado (comentarios opcionales)
          if (err?.status !== 401) {
            this.errorMsg.set('No se pudieron cargar los comentarios');
            this.safeTimeout(() => this.errorMsg.set(null), 4000);
          }
        }
      });
  }

  cargarReacciones(postId: number): void {
    this.reaccionService.obtenerReaccionesPost(postId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          this.reacciones.set({
            likes: data?.likes ?? data?.like ?? 0,
            loves: data?.loves ?? data?.love ?? 0,
            haha: data?.haha ?? data?.hahas ?? 0,
            wow: data?.wow ?? data?.wows ?? 0,
            sad: data?.sad ?? data?.sads ?? 0,
            angry: data?.angry ?? data?.angrys ?? 0
          });
        },
        error: (err) => {
          if (isDevMode()) console.error('[cargarReacciones] ERROR:', err);
          // Silencioso: reacciones son opcionales para invitados
        }
      });
  }

  cargarCompartidos(postId: number): void {
    this.compartidoService.contarCompartidos(postId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => this.totalCompartidos.set(res.total || 0),
        error: (err) => {
          if (isDevMode()) console.error('[cargarCompartidos] ERROR:', err);
        }
      });
  }

  reaccionar(tipo: string, event?: MouseEvent): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reaccionar a las publicaciones.');
      return;
    }
    const postId = Number(this.id());
    if (!postId) return;

    this.reaccionService.reaccionarPost(postId, tipo)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          this.reacciones.set({
            likes: data?.likes ?? data?.like ?? 0,
            loves: data?.loves ?? data?.love ?? 0,
            haha: data?.haha ?? data?.hahas ?? 0,
            wow: data?.wow ?? data?.wows ?? 0,
            sad: data?.sad ?? data?.sads ?? 0,
            angry: data?.angry ?? data?.angrys ?? 0
          });
          const userKey = this.getUserKey(tipo);
          this.userReactions.update(prev => ({ ...prev, [userKey]: !prev[userKey] }));
        },
        error: () => {
          this.errorMsg.set('Error al procesar la reaccion');
          this.safeTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  reaccionarComentario(comentarioId: number, tipo: string, event?: MouseEvent): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reaccionar a los comentarios.');
      return;
    }
    this.comentarioService.reaccionarComentario(comentarioId, tipo)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          const reaccionesNorm = {
            likes: data?.likes ?? data?.like ?? 0,
            loves: data?.loves ?? data?.love ?? 0
          };
          this.comentarios.update(lista =>
            lista.map(c => {
              if (c.id === comentarioId) {
                const userReactions = c.userReactions || { like: false, love: false };
                const key = tipo as 'like' | 'love';
                return {
                  ...c,
                  reacciones: reaccionesNorm,
                  userReactions: { ...userReactions, [key]: !userReactions[key] }
                };
              }
              return c;
            })
          );
        },
        error: (err) => {
          if (isDevMode()) console.error('[reaccionarComentario] ERROR:', err);
        }
      });
  }

  reaccionarRespuesta(comentarioId: number, respuestaId: number, tipo: string, event?: MouseEvent): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reaccionar a las respuestas.');
      return;
    }
    this.comentarioService.reaccionarRespuesta(respuestaId, tipo)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          const reaccionesNorm = {
            likes: data?.likes ?? data?.like ?? 0,
            loves: data?.loves ?? data?.love ?? 0
          };
          this.comentarios.update(lista =>
            lista.map(c => {
              if (c.id === comentarioId && c.respuestas) {
                return {
                  ...c,
                  respuestas: c.respuestas.map(r => {
                    if (r.id !== respuestaId) return r;
                    const userReactions = r.userReactions || { like: false, love: false };
                    const key = tipo as 'like' | 'love';
                    return {
                      ...r,
                      reacciones: reaccionesNorm,
                      userReactions: { ...userReactions, [key]: !userReactions[key] }
                    };
                  })
                };
              }
              return c;
            })
          );
        },
        error: (err) => {
          if (isDevMode()) console.error('[reaccionarRespuesta] ERROR:', err);
        }
      });
  }

  enviarComentario(): void {
    if (this.enviandoComentario()) return;

    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para comentar.');
      return;
    }

    let contenido = (this.formComentario.getRawValue().contenido || '').trim();

    if (!contenido) {
      const inputEl = document.querySelector<HTMLInputElement>(
        'form.comentarios__form input.comentarios__input'
      );
      const domValue = (inputEl?.value || '').trim();
      if (domValue) {
        contenido = domValue;
        this.formComentario.get('contenido')?.setValue(contenido);
      }
    }

    if (contenido.length < 2) {
      this.formComentario.markAllAsTouched();
      this.errorMsg.set('El comentario debe tener al menos 2 caracteres');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    if (contenido.length > 2000) {
      this.errorMsg.set('El comentario no puede superar los 2000 caracteres');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }

    this.enviandoComentario.set(true);
    this.comentarioService.crear(Number(this.id()), contenido)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (nuevo) => {
          this.comentarios.update((lista) => [...lista, {
            ...nuevo,
            reacciones: { likes: 0, loves: 0 },
            respuestas: [],
            totalRespuestas: 0,
            mostrandoRespuestas: false,
            mostrandoFormularioRespuesta: false,
            cargandoRespuestas: false,
            userReactions: { like: false, love: false }
          }]);
          this.post.update(p => p ? { ...p, totalComentarios: (p.totalComentarios || 0) + 1 } : p);
          this.formComentario.reset();
          const inputEl = document.querySelector<HTMLInputElement>(
            'form.comentarios__form input.comentarios__input'
          );
          if (inputEl) inputEl.value = '';
          this.enviandoComentario.set(false);
        },
        error: (err) => {
          if (isDevMode()) console.error('[enviarComentario] POST ERROR:', err);
          this.errorMsg.set(err?.error?.error || 'Error al enviar comentario');
          this.enviandoComentario.set(false);
          this.safeTimeout(() => this.errorMsg.set(null), 4000);
        },
      });
  }

  enviarRespuesta(comentarioId: number): void {
    if (this.enviandoRespuesta() !== null) return;

    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para responder.');
      return;
    }
    if (this.formRespuesta.invalid) {
      this.formRespuesta.markAllAsTouched();
      return;
    }
    const contenido = (this.formRespuesta.getRawValue().contenido || '').trim();
    if (!contenido) return;

    this.enviandoRespuesta.set(comentarioId);
    this.comentarioService.crearRespuesta(comentarioId, contenido)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (nueva) => {
          const respuestaConUI = {
            ...nueva,
            reacciones: nueva.reacciones || { likes: 0, loves: 0 },
            userReactions: nueva.userReactions || { like: false, love: false }
          };
          this.comentarios.update(lista =>
            lista.map(c => {
              if (c.id === comentarioId) {
                const respuestas = c.respuestas || [];
                return {
                  ...c,
                  respuestas: [...respuestas, respuestaConUI],
                  totalRespuestas: (c.totalRespuestas || 0) + 1,
                  mostrandoFormularioRespuesta: false,
                  mostrandoRespuestas: true
                };
              }
              return c;
            })
          );
          this.formRespuesta.reset();
          this.enviandoRespuesta.set(null);
        },
        error: () => {
          this.errorMsg.set('Error al enviar respuesta');
          this.enviandoRespuesta.set(null);
          this.safeTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  toggleResponder(comentarioId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para responder.');
      return;
    }
    this.comentarios.update(lista =>
      lista.map(c => c.id === comentarioId
        ? { ...c, mostrandoFormularioRespuesta: !c.mostrandoFormularioRespuesta }
        : c
      )
    );
  }

  toggleVerRespuestas(comentarioId: number): void {
    this.comentarios.update(lista =>
      lista.map(c => {
        if (c.id === comentarioId) {
          const mostrando = !c.mostrandoRespuestas;
          if (mostrando && (!c.respuestas || c.respuestas.length === 0)) {
            this.cargarRespuestas(comentarioId);
          }
          return { ...c, mostrandoRespuestas: mostrando };
        }
        return c;
      })
    );
  }

  cargarRespuestas(comentarioId: number): void {
    this.comentarios.update(lista =>
      lista.map(c => c.id === comentarioId ? { ...c, cargandoRespuestas: true } : c)
    );
    this.comentarioService.listarRespuestas(comentarioId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: any) => {
          const lista: any[] = Array.isArray(data)
            ? data
            : data?.content ?? data?.data ?? data?.respuestas ?? [];

          const respuestasConUI = lista.map(r => ({
            ...r,
            userReactions: r.userReactions || { like: false, love: false }
          }));
          this.comentarios.update(lista =>
            lista.map(c => c.id === comentarioId
              ? {
                  ...c,
                  respuestas: respuestasConUI,
                  totalRespuestas: respuestasConUI.length,
                  cargandoRespuestas: false
                }
              : c
            )
          );
        },
        error: (err) => {
          if (isDevMode()) console.error('[cargarRespuestas] ERROR:', err);
          this.comentarios.update(lista =>
            lista.map(c => c.id === comentarioId ? { ...c, cargandoRespuestas: false } : c)
          );
        }
      });
  }

  // ============================================================
  // ELIMINAR COMENTARIO
  // ============================================================

  abrirConfirmEliminarComentario(comentarioId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para eliminar comentarios.');
      return;
    }
    const comentario = this.comentarios().find(c => c.id === comentarioId);
    if (!comentario) {
      this.errorMsg.set('El comentario ya no existe');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    if (!this.esAutor(comentario.autor)) {
      this.errorMsg.set('Solo puedes eliminar tus propios comentarios');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }

    this.comentarioAEliminar.set(comentarioId);
    this.errorEliminacion.set(null);
    this.mostrarConfirmEliminarComentario.set(true);
  }

  cerrarConfirmEliminarComentario(): void {
    if (this.eliminandoComentario()) return;
    this.mostrarConfirmEliminarComentario.set(false);
    this.comentarioAEliminar.set(null);
    this.errorEliminacion.set(null);
  }

  confirmarEliminarComentario(): void {
    if (this.eliminandoComentario()) return;

    const comentarioId = this.comentarioAEliminar();
    if (!comentarioId) return;

    this.eliminandoComentario.set(true);
    this.errorEliminacion.set(null);

    this.comentarioService.eliminar(comentarioId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.comentarios.update(lista => lista.filter(c => c.id !== comentarioId));
          this.post.update(p => p ? { ...p, totalComentarios: Math.max(0, (p.totalComentarios || 0) - 1) } : p);
          this.eliminandoComentario.set(false);
          this.mostrarConfirmEliminarComentario.set(false);
          this.comentarioAEliminar.set(null);
          this.errorEliminacion.set(null);
        },
        error: (err) => {
          this.eliminandoComentario.set(false);

          if (err.status === 404) {
            this.comentarios.update(lista => lista.filter(c => c.id !== comentarioId));
            this.post.update(p => p ? { ...p, totalComentarios: Math.max(0, (p.totalComentarios || 0) - 1) } : p);
            this.mostrarConfirmEliminarComentario.set(false);
            this.comentarioAEliminar.set(null);
            this.errorMsg.set('El comentario ya habia sido eliminado');
            this.safeTimeout(() => this.errorMsg.set(null), 3000);
            return;
          }

          if (err.status === 403) {
            this.errorEliminacion.set('No tienes permiso para eliminar este comentario');
            return;
          }

          const mensaje = err?.error?.error
            || err?.error?.mensaje
            || err?.error?.message
            || 'No se pudo eliminar el comentario. Intenta de nuevo.';
          this.errorEliminacion.set(String(mensaje));
        }
      });
  }

  // ============================================================
  // ELIMINAR RESPUESTA
  // ============================================================

  abrirConfirmEliminarRespuesta(comentarioId: number, respuestaId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para eliminar respuestas.');
      return;
    }
    const comentario = this.comentarios().find(c => c.id === comentarioId);
    const respuesta = comentario?.respuestas?.find(r => r.id === respuestaId);
    if (!respuesta) {
      this.errorMsg.set('La respuesta ya no existe');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    if (!this.esAutor(respuesta.autor)) {
      this.errorMsg.set('Solo puedes eliminar tus propias respuestas');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }

    this.respuestaAEliminar.set({ comentarioId, respuestaId });
    this.errorEliminacion.set(null);
    this.mostrarConfirmEliminarRespuesta.set(true);
  }

  cerrarConfirmEliminarRespuesta(): void {
    if (this.eliminandoComentario()) return;
    this.mostrarConfirmEliminarRespuesta.set(false);
    this.respuestaAEliminar.set(null);
    this.errorEliminacion.set(null);
  }

  confirmarEliminarRespuesta(): void {
    if (this.eliminandoComentario()) return;

    const objetivo = this.respuestaAEliminar();
    if (!objetivo) return;

    this.eliminandoComentario.set(true);
    this.errorEliminacion.set(null);

    this.comentarioService.eliminarRespuesta(objetivo.respuestaId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.comentarios.update(lista =>
            lista.map(c => {
              if (c.id === objetivo.comentarioId && c.respuestas) {
                return {
                  ...c,
                  respuestas: c.respuestas.filter(r => r.id !== objetivo.respuestaId),
                  totalRespuestas: Math.max(0, (c.totalRespuestas || 0) - 1)
                };
              }
              return c;
            })
          );
          this.eliminandoComentario.set(false);
          this.mostrarConfirmEliminarRespuesta.set(false);
          this.respuestaAEliminar.set(null);
          this.errorEliminacion.set(null);
        },
        error: (err) => {
          this.eliminandoComentario.set(false);

          if (err.status === 404) {
            this.comentarios.update(lista =>
              lista.map(c => {
                if (c.id === objetivo.comentarioId && c.respuestas) {
                  return {
                    ...c,
                    respuestas: c.respuestas.filter(r => r.id !== objetivo.respuestaId),
                    totalRespuestas: Math.max(0, (c.totalRespuestas || 0) - 1)
                  };
                }
                return c;
              })
            );
            this.mostrarConfirmEliminarRespuesta.set(false);
            this.respuestaAEliminar.set(null);
            this.errorMsg.set('La respuesta ya habia sido eliminada');
            this.safeTimeout(() => this.errorMsg.set(null), 3000);
            return;
          }

          if (err.status === 403) {
            this.errorEliminacion.set('No tienes permiso para eliminar esta respuesta');
            return;
          }

          const mensaje = err?.error?.error
            || err?.error?.mensaje
            || err?.error?.message
            || 'No se pudo eliminar la respuesta. Intenta de nuevo.';
          this.errorEliminacion.set(String(mensaje));
        }
      });
  }

  // ============================================================
  // REPORTES / COMPARTIR
  // ============================================================

  reportarPost(): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reportar publicaciones.');
      return;
    }
    this.tipoReporteActual.set('POST');
    this.datosReporte.set({ postId: Number(this.id()) });
    this.mostrarModalReporte.set(true);
  }

  reportarComentario(comentarioId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reportar comentarios.');
      return;
    }
    this.tipoReporteActual.set('COMENTARIO');
    this.datosReporte.set({ comentarioId });
    this.mostrarModalReporte.set(true);
  }

  reportarRespuesta(respuestaId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reportar respuestas.');
      return;
    }
    this.tipoReporteActual.set('RESPUESTA');
    this.datosReporte.set({ respuestaId });
    this.mostrarModalReporte.set(true);
  }

  reportarUsuario(usuarioId: number): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para reportar usuarios.');
      return;
    }
    this.tipoReporteActual.set('USUARIO');
    this.datosReporte.set({ usuarioReportadoId: usuarioId });
    this.mostrarModalReporte.set(true);
  }

  cerrarModalReporte(): void {
    this.mostrarModalReporte.set(false);
  }

  abrirModalCompartir(): void {
    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para compartir publicaciones.');
      return;
    }
    this.mostrarModalCompartir.set(true);
  }

  cerrarModalCompartir(): void {
    this.mostrarModalCompartir.set(false);
    this.cargarCompartidos(Number(this.id()));
  }

  // ============================================================
  // SUBTÍTULOS
  // ============================================================

  tieneSubtitulos(adjunto: Adjunto): boolean {
    return !!(adjunto.subtitulos && adjunto.subtitulos.length > 0);
  }

  toggleSubtitulos(adjuntoId: number): void {
    this.subtitulosActivos.update(prev => ({ ...prev, [adjuntoId]: !prev[adjuntoId] }));
  }

  cambiarIdiomaSubtitulos(adjuntoId: number, idioma: string): void {
    this.idiomaSeleccionado.update(prev => ({ ...prev, [adjuntoId]: idioma }));
    this.subtitulosActivos.update(prev => ({ ...prev, [adjuntoId]: true }));
  }

  /**
   * FIX: acepta tanto Adjunto como MultiMediaItem.
   * Solo necesita `id` y `subtitulos`, no el objeto completo.
   */
  obtenerSubtituloActivo(media: ConSubtitulos): Subtitulo | undefined {
    if (!media.subtitulos?.length) return undefined;
    const idioma = this.idiomaSeleccionado()[media.id];
    if (idioma) return media.subtitulos.find(s => s.idioma === idioma);
    return media.subtitulos.find(s => s.porDefecto) || media.subtitulos[0];
  }

  onSubtituloSeleccionado(event: Event, adjuntoId: number): void {
    const input = event.target as HTMLInputElement | null;
    if (!input) return;

    if (!this.authService.isAuthenticated()) {
      this.abrirAviso('Debes registrarte para subir subtitulos.');
      input.value = '';
      return;
    }

    const file = input.files?.[0];
    if (!file) { input.value = ''; return; }

    if (!file.name.toLowerCase().endsWith('.vtt')) {
      this.errorMsg.set('Solo se permiten archivos .vtt para subtitulos');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      this.errorMsg.set('El archivo .vtt no debe superar los 2MB');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    const idiomaRaw = prompt('Codigo de idioma (ej: es, en, pt):', 'es');
    const idioma = (idiomaRaw || '').trim().toLowerCase();
    if (!/^[a-z]{2}(-[a-z]{2})?$/.test(idioma)) {
      this.errorMsg.set('Codigo de idioma invalido (ej: es, en, pt)');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    const etiquetaRaw = prompt('Nombre visible del idioma (ej: Espanol):', 'Espanol');
    const etiqueta = (etiquetaRaw || '').trim();
    if (!etiqueta || etiqueta.length > 40 || /[\u0000-\u001f\u007f<>]/.test(etiqueta)) {
      this.errorMsg.set('Nombre de idioma invalido');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    this.subiendoSubtitulo.set(adjuntoId);

    this.postService.subirSubtitulo(adjuntoId, file, idioma, etiqueta, true)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (nuevoSub) => {
          this.post.update(p => {
            if (!p) return p;
            return {
              ...p,
              adjuntos: p.adjuntos.map(a => {
                if (a.id !== adjuntoId) return a;
                const subtitulos = [...(a.subtitulos || []), nuevoSub];
                return { ...a, subtitulos };
              })
            };
          });
          this.idiomaSeleccionado.update(prev => ({ ...prev, [adjuntoId]: nuevoSub.idioma }));
          this.subtitulosActivos.update(prev => ({ ...prev, [adjuntoId]: true }));
          this.subiendoSubtitulo.set(null);
          input.value = '';
        },
        error: () => {
          this.errorMsg.set('Error al subir subtitulos');
          this.subiendoSubtitulo.set(null);
          input.value = '';
          this.safeTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  getUserKey(tipo: string): 'like' | 'love' | 'haha' | 'wow' | 'sad' | 'angry' {
    switch (tipo) {
      case 'like': return 'like';
      case 'love': return 'love';
      case 'haha': return 'haha';
      case 'wow': return 'wow';
      case 'sad': return 'sad';
      case 'angry': return 'angry';
      default: return 'like';
    }
  }

  volverAlFeed(): void {
    this.router.navigate(['/comunidad']);
  }

  // ============================================================
  // TIPOS DE ADJUNTO
  // ============================================================

  esImagen(adjunto: Adjunto): boolean {
    if (!adjunto) return false;
    const tipo = adjunto.tipo?.toLowerCase() || '';
    const nombre = adjunto.nombre?.toLowerCase() || '';
    if (tipo === 'imagen' || tipo === 'image' || tipo === 'gif') return true;
    if (tipo === 'archivo' || tipo === 'file') {
      const ext = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.tiff', '.ico'];
      return ext.some(e => nombre.endsWith(e));
    }
    return false;
  }

  esVideo(adjunto: Adjunto): boolean {
    if (!adjunto) return false;
    const tipo = adjunto.tipo?.toLowerCase() || '';
    const nombre = adjunto.nombre?.toLowerCase() || '';
    const mime = adjunto.mimeType?.toLowerCase() || '';
    if (tipo === 'video') return true;
    if (mime.startsWith('video/')) return true;
    const ext = ['.mp4', '.webm', '.ogg', '.mov', '.avi', '.mkv', '.m4v'];
    return ext.some(e => nombre.endsWith(e));
  }

  obtenerImagenes(): Adjunto[] {
    return (this.post()?.adjuntos || []).filter(a => this.esImagen(a));
  }
  obtenerVideos(): Adjunto[] {
    return (this.post()?.adjuntos || []).filter(a => this.esVideo(a));
  }
  obtenerOtrosAdjuntos(): Adjunto[] {
    return (this.post()?.adjuntos || []).filter(a => !this.esImagen(a) && !this.esVideo(a));
  }
  cantidadImagenes(): number { return this.obtenerImagenes().length; }
  tieneImagenes(): boolean { return this.cantidadImagenes() > 0; }
  tieneVideos(): boolean { return this.obtenerVideos().length > 0; }
  tieneOtrosAdjuntos(): boolean { return this.obtenerOtrosAdjuntos().length > 0; }
  tieneAdjuntos(): boolean { return (this.post()?.adjuntos || []).length > 0; }

  getIconoAdjunto(adjunto: Adjunto): string {
    if (!adjunto) return 'Archivo';
    if (adjunto.tipo === 'link') return 'Enlace';
    const nombre = adjunto.nombre?.toLowerCase() || '';
    if (nombre.endsWith('.pdf')) return 'PDF';
    if (nombre.endsWith('.doc') || nombre.endsWith('.docx')) return 'DOC';
    if (nombre.endsWith('.zip') || nombre.endsWith('.rar')) return 'ZIP';
    if (nombre.endsWith('.txt')) return 'TXT';
    if (nombre.endsWith('.vtt') || nombre.endsWith('.srt')) return 'SUB';
    return 'Archivo';
  }

  // ============================================================
  // MULTIMEDIA (IMÁGENES + VIDEOS) — carrusel unificado
  // ============================================================

  obtenerMultimedia(): MultiMediaItem[] {
    const adjuntos = this.post()?.adjuntos || [];
    return adjuntos
      .filter(a => this.esImagen(a) || this.esVideo(a))
      .map(a => ({
        id: a.id,
        tipo: this.esVideo(a) ? 'video' as const : 'imagen' as const,
        url: a.url,
        nombre: a.nombre,
        miniaturaUrl: a.miniaturaUrl,
        subtitulos: a.subtitulos,
      }));
  }

  cantidadMultimedia(): number {
    return this.obtenerMultimedia().length;
  }

  tieneMultimedia(): boolean {
    return this.cantidadMultimedia() > 0;
  }

  tieneSubtitulosDeVideo(media: ConSubtitulos): boolean {
    return !!(media.subtitulos && media.subtitulos.length > 0);
  }

  irMediaAnterior(): void {
    if (this.indiceMediaActual() > 0) {
      this.indiceMediaActual.update(i => i - 1);
    }
  }

  irMediaSiguiente(): void {
    const total = this.cantidadMultimedia();
    if (this.indiceMediaActual() < total - 1) {
      this.indiceMediaActual.update(i => i + 1);
    }
  }

  irAMedia(index: number): void {
    if (index >= 0 && index < this.cantidadMultimedia()) {
      this.indiceMediaActual.set(index);
    }
  }

  // Swipe
  onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
    this.touchDeltaX = 0;
    this.touchDeltaY = 0;
  }

  onTouchMove(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    this.touchDeltaX = t.clientX - this.touchStartX;
    this.touchDeltaY = t.clientY - this.touchStartY;
  }

  onTouchEnd(): void {
    const dx = this.touchDeltaX;
    const dy = this.touchDeltaY;
    if (Math.abs(dx) < this.SWIPE_THRESHOLD) return;
    if (Math.abs(dx) < Math.abs(dy)) return;
    if (dx < 0) this.irMediaSiguiente();
    else this.irMediaAnterior();
    this.touchDeltaX = 0;
    this.touchDeltaY = 0;
  }

  // ============================================================
  // LIGHTBOX (visor flotante de imágenes — misma página)
  // ============================================================

  abrirLightbox(url: string, alt: string): void {
    const imagenes = this.obtenerImagenes();
    const idx = imagenes.findIndex(img => this.getAdjuntoUrl(img.url) === url);
    this.indiceLightbox.set(idx >= 0 ? idx : 0);
    this.lightboxUrl.set(url);
    this.lightboxAlt.set(alt);
    this.lightboxAbierto.set(true);
    document.body.style.overflow = 'hidden';
  }

  cerrarLightbox(): void {
    this.lightboxAbierto.set(false);
    this.lightboxUrl.set(null);
    this.lightboxAlt.set('');
    document.body.style.overflow = '';
  }

  cantidadImagenesLightbox(): number {
    return this.obtenerImagenes().length;
  }

  lightboxAnterior(): void {
    const idx = this.indiceLightbox();
    if (idx <= 0) return;
    const imagenes = this.obtenerImagenes();
    const nueva = idx - 1;
    this.indiceLightbox.set(nueva);
    const url = this.getAdjuntoUrl(imagenes[nueva]?.url);
    if (url) this.lightboxUrl.set(url);
    this.lightboxAlt.set(imagenes[nueva]?.nombre || '');
  }

  lightboxSiguiente(): void {
    const idx = this.indiceLightbox();
    const imagenes = this.obtenerImagenes();
    if (idx >= imagenes.length - 1) return;
    const nueva = idx + 1;
    this.indiceLightbox.set(nueva);
    const url = this.getAdjuntoUrl(imagenes[nueva]?.url);
    if (url) this.lightboxUrl.set(url);
    this.lightboxAlt.set(imagenes[nueva]?.nombre || '');
  }

  // ============================================================
  // ERROR HANDLERS DE MEDIA
  // ============================================================

  onImageError(event: Event): void {
    const target = event.target as HTMLImageElement | HTMLVideoElement;
    if (target instanceof HTMLImageElement) {
      target.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="300"%3E%3Crect width="400" height="300" fill="%231b232c"/%3E%3Ctext x="50%25" y="50%25" font-family="Arial" font-size="14" fill="%235a6a7a" text-anchor="middle" dy=".3em"%3EImagen no disponible%3C/text%3E%3C/svg%3E';
      target.alt = 'Imagen no disponible';
    }
  }

  onAvatarError(event: Event): void {
    const img = event.target as HTMLImageElement;
    img.style.display = 'none';
  }

  getInicialUsuario(): string {
    const usuario = this.authService.usuario();
    return usuario?.nombreUsuario?.charAt(0)?.toUpperCase() || '?';
  }
}