// src/app/features/settings/settings.component.ts
import { Component, OnInit, signal, computed, inject, OnDestroy, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { debounceTime, distinctUntilChanged, switchMap, takeUntil, catchError, map } from 'rxjs/operators';
import { Subject, of, EMPTY } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';
import { PersonalizacionService } from '../../../core/services/personalizacion.service';
import { PersonalizacionStore } from '../../../core/services/personalizacion-store.service';
import { UserService } from '../../../core/services/user.service';
import { ChatService } from '../../../core/services/chat.service';
import { BloqueoService, Bloqueo } from '../../../core/services/bloqueo.service';
import { SolicitudService, SolicitudContacto } from '../../../core/services/solicitud.service';
import { ContactosService, Contacto } from '../../../core/services/contactos.service';
import { ImageSanitizerService } from '../../../core/services/image-sanitizer.service';
import { PostsOcultosService } from '../../../core/services/posts-ocultos.service';
import { User } from '../../../core/models/user.model';
import { environment } from '../../../../environments/environment';

import { KeyboardHelpComponent } from '../../../shared/components/keyboard-help/keyboard-help.component';
import { KeyboardShortcutsService } from '../../../core/services/keyboard-shortcuts.service';
import { AvisoLoginComponent } from '../../../shared/components/aviso-login/aviso-login.component';
import { PullToRefreshDirective } from '../../../shared/directives/pull-to-refresh.directive';

type SeccionActiva = 'perfil' | 'solicitudes' | 'contactos' | 'bloqueados' | 'accesibilidad' | 'cuenta';
type EstadoRelacion = 'DESCONOCIDO' | 'CONTACTO' | 'SOLICITUD_ENVIADA' | 'SOLICITUD_RECIBIDA' | 'YO_MISMO';

const MAX_CONSULTAS_RELACION = 5;
const MIN_CARACTERES_BUSQUEDA = 2;

@Component({
  selector: 'kiert-settings',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    KeyboardHelpComponent,
    AvisoLoginComponent,
    PullToRefreshDirective
  ],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit, OnDestroy {
  private authService = inject(AuthService);
  private personalizacionService = inject(PersonalizacionService);
  private userService = inject(UserService);
  private chatService = inject(ChatService);
  private bloqueoService = inject(BloqueoService);
  private solicitudService = inject(SolicitudService);
  private contactosService = inject(ContactosService);
  private imageSanitizer = inject(ImageSanitizerService);
  private http = inject(HttpClient);
  private postsOcultos = inject(PostsOcultosService);
  public personalizacionStore = inject(PersonalizacionStore);
  private fb = inject(FormBuilder);
  private router = inject(Router);

  public shortcuts = inject(KeyboardShortcutsService);

  private destroy$ = new Subject<void>();
  private usuarioSeleccionandoTema = false;

  // ✅ Hacemos pública esta variable para usarla en el HTML
  public readonly chatHabilitado = environment.chatPrivadoEnabled ?? false;

  // ============================================================
  // USUARIO / ESTADO BASE
  // ============================================================
  usuario = this.authService.usuario;
  cargando = signal(false);
  buscando = signal(false);
  enviandoSolicitud = signal(false);
  errorMsg = signal<string | null>(null);
  exitoMsg = signal<string | null>(null);
  editandoPerfil = signal(false);
  busquedaUsuario = signal<string>('');
  usuarioBuscado = signal<User | null>(null);
  usuariosEncontrados = signal<User[]>([]);
  busquedaError = signal<string | null>(null);
  mostrandoResultados = signal(false);
  solicitudEnviada = signal<number | null>(null);

  estadosRelacion = signal<Map<number, EstadoRelacion>>(new Map());

  seccionActiva = signal<SeccionActiva>('perfil');

  // ============================================================
  // BLOQUEADOS
  // ============================================================
  bloqueados = signal<Bloqueo[]>([]);
  cargandoBloqueados = signal(false);
  busquedaBloqueado = signal('');

  bloqueadosFiltrados = computed(() => {
    const query = this.busquedaBloqueado().toLowerCase().trim();
    if (!query) return this.bloqueados();
    return this.bloqueados().filter(b =>
      b.usuarioBloqueadoNombre?.toLowerCase().includes(query) ||
      b.motivo?.toLowerCase().includes(query)
    );
  });

  // ============================================================
  // SOLICITUDES PENDIENTES
  // ============================================================
  solicitudesPendientes = signal<SolicitudContacto[]>([]);
  solicitudesEnviadas = signal<SolicitudContacto[]>([]);
  cargandoSolicitudes = signal(false);
  solicitudProcesando = signal<number | null>(null);
  busquedaSolicitud = signal('');

  cantidadSolicitudesPendientes = computed(() => this.solicitudesPendientes().length);

  solicitudesFiltradas = computed(() => {
    const q = this.busquedaSolicitud().toLowerCase().trim();
    const lista = this.solicitudesPendientes();
    if (!q) return lista;
    return lista.filter(s => s.nombreUsuario?.toLowerCase().includes(q));
  });

  // ============================================================
  // CONTACTOS / AMIGOS
  // ============================================================
  contactos = signal<Contacto[]>([]);
  cargandoContactos = signal(false);
  busquedaContacto = signal('');
  showContactosSelector = signal(false);
  contactoProcesando = signal<number | null>(null);

  cantidadContactos = computed(() => this.contactos().length);

  contactosFiltrados = computed(() => {
    const q = this.busquedaContacto().toLowerCase().trim();
    const lista = this.contactos();
    if (!q) return lista;
    return lista.filter(c =>
      c.nombreUsuario?.toLowerCase().includes(q) ||
      (c.bio ?? '').toLowerCase().includes(q)
    );
  });

  // ============================================================
  // POSTS OCULTOS / MODALES
  // ============================================================
  mostrarAvisoLogin = signal(false);
  mensajeAvisoLogin = signal('Debes registrarte para acceder a los ajustes.');

  mostrarModalEliminar = signal(false);
  confirmacionTexto = signal('');

  mostrarModalOcultos = signal(false);

  cantidadOcultos = computed(() => this.postsOcultos.total());
  postsOcultosLista = computed(() => this.postsOcultos.lista());

  busquedaOculto = signal('');
  postsOcultosFiltrados = computed(() => {
    const q = this.busquedaOculto().toLowerCase().trim();
    const lista = this.postsOcultosLista();
    if (!q) return lista;
    return lista.filter(p =>
      (p.titulo ?? '').toLowerCase().includes(q) ||
      (p.autorNombre ?? '').toLowerCase().includes(q)
    );
  });

  // ============================================================
  // PULL TO REFRESH
  // ============================================================
  isRefreshing = signal(false);
  pullDistance = signal(0);
  pullOpacity = signal(0);

  // ============================================================
  // SELECTORES
  // ============================================================
  showThemeSelector = signal(false);
  showFrameSelector = signal(false);
  showBackgroundSelector = signal(false);
  showFontSizeSelector = signal(false);
  showOcultosSelector = signal(false);
  showBloqueadosSelector = signal(false);
  showSolicitudesSelector = signal(false);

  private busquedaSubject = new Subject<string>();

  selectedTheme = signal<string>('default');
  selectedFrame = signal<string>('none');
  selectedBackground = signal<string>('default');

  colorThemes = this.personalizacionStore.colorThemes;
  marcosData = this.personalizacionStore.marcosData;
  fondosData = this.personalizacionStore.fondosData;

  escalaFuente = this.personalizacionStore.escalaFuente;
  etiquetaEscala = this.personalizacionStore.etiquetaEscala;
  porcentajeEscala = this.personalizacionStore.porcentajeEscala;
  tamanosPredefinidos = this.personalizacionStore.tamanosPredefinidos;

  formPerfil = this.fb.group({
    nombreUsuario: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(20)]],
    email: ['', [Validators.required, Validators.email]],
    bio: ['', [Validators.maxLength(150)]],
  });

  constructor() {
    effect(() => {
      const personalizacion = this.personalizacionStore.personalizacion();
      if (!personalizacion) return;
      if (this.usuarioSeleccionandoTema) return;

      const tema = personalizacion.temaId || 'default';
      const marco = personalizacion.marcoId || 'none';
      const fondo = personalizacion.fondoId || 'default';

      if (this.selectedTheme() !== tema) this.selectedTheme.set(tema);
      if (this.selectedFrame() !== marco) this.selectedFrame.set(marco);
      if (this.selectedBackground() !== fondo) this.selectedBackground.set(fondo);

      this.aplicarTemaGlobal(tema);
      this.aplicarMarcoGlobal(marco);
      this.aplicarFondoGlobal(fondo);
    });
  }

  get estaLogueado(): boolean {
    return this.authService.estaLogueado();
  }

  // ============================================================
  // AVISO LOGIN
  // ============================================================
  abrirAvisoLogin(mensaje: string): void {
    this.mensajeAvisoLogin.set(mensaje);
    this.mostrarAvisoLogin.set(true);
  }

  irALogin(): void {
    this.mostrarAvisoLogin.set(false);
    this.router.navigate(['/login'], { queryParams: { returnUrl: '/ajustes' } });
  }

  cerrarAvisoLogin(): void {
    this.mostrarAvisoLogin.set(false);
  }

  // ============================================================
  // CICLO DE VIDA
  // ============================================================
  ngOnInit(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para acceder a los ajustes de tu cuenta.');
      return;
    }

    this.cargarDatosUsuario();
    this.personalizacionStore.cargarPersonalizacion();
    this.personalizacionStore.cargarMarcos();
    this.personalizacionStore.cargarFondos();
    this.cargarBloqueados();
    this.cargarSolicitudesPendientes();
    this.cargarContactos();

    const current = this.personalizacionStore.personalizacion();
    if (current) {
      const tema = current.temaId || 'default';
      const marco = current.marcoId || 'none';
      const fondo = current.fondoId || 'default';

      this.selectedTheme.set(tema);
      this.selectedFrame.set(marco);
      this.selectedBackground.set(fondo);

      this.aplicarTemaGlobal(tema);
      this.aplicarMarcoGlobal(marco);
      this.aplicarFondoGlobal(fondo);
    }

    this.busquedaSubject.pipe(
      map(q => q.trim()),
      debounceTime(400),
      distinctUntilChanged(),
      switchMap(username => {
        if (username.length < MIN_CARACTERES_BUSQUEDA) {
          this.usuariosEncontrados.set([]);
          this.usuarioBuscado.set(null);
          this.busquedaError.set(null);
          this.mostrandoResultados.set(false);
          this.buscando.set(false);
          return EMPTY;
        }

        this.buscando.set(true);
        this.mostrandoResultados.set(true);

        return this.userService.buscarUsuarios(username).pipe(
          catchError(() => of<User[]>([]))
        );
      }),
      takeUntil(this.destroy$)
    ).subscribe({
      next: (usuarios: User[]) => {
        this.buscando.set(false);
        if (usuarios && usuarios.length > 0) {
          this.onUsuariosEncontrados(usuarios);
        } else {
          this.usuariosEncontrados.set([]);
          this.usuarioBuscado.set(null);
          this.busquedaError.set('No se encontraron usuarios');
        }
      },
      error: () => {
        this.buscando.set(false);
        this.usuariosEncontrados.set([]);
        this.busquedaError.set('Error al buscar usuarios');
      }
    });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  // ============================================================
  // SOLICITUDES
  // ============================================================
  cargarSolicitudesPendientes(): void {
    if (!this.estaLogueado) return;
    this.cargandoSolicitudes.set(true);

    this.solicitudService.listarPendientesRecibidas()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.solicitudesPendientes.set(data || []);
          this.cargandoSolicitudes.set(false);
        },
        error: (err) => {
          console.error('Error cargando solicitudes:', err);
          this.cargandoSolicitudes.set(false);
        }
      });
  }

  toggleSolicitudesSelector(): void {
    this.showSolicitudesSelector.update(v => !v);
    this.cerrarOtrosSelectores('solicitudes');
    if (this.showSolicitudesSelector() && this.solicitudesPendientes().length === 0) {
      this.cargarSolicitudesPendientes();
    }
  }

  aceptarSolicitud(solicitudId: number): void {
    if (!this.estaLogueado || this.solicitudProcesando()) return;
    this.solicitudProcesando.set(solicitudId);

    this.solicitudService.aceptar(solicitudId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.solicitudProcesando.set(null);
          this.solicitudesPendientes.update(list => list.filter(s => s.id !== solicitudId));
          this.cargarContactos();   // ✅ recarga contactos para reflejar el nuevo amigo
          this.exitoMsg.set('Solicitud aceptada. Ahora son contactos.');
          setTimeout(() => this.exitoMsg.set(null), 3000);
        },
        error: (err) => {
          this.solicitudProcesando.set(null);
          this.errorMsg.set(err?.error?.error || err?.error?.mensaje || 'Error al aceptar la solicitud');
          setTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  rechazarSolicitud(solicitudId: number): void {
    if (!this.estaLogueado || this.solicitudProcesando()) return;
    this.solicitudProcesando.set(solicitudId);

    this.solicitudService.rechazar(solicitudId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.solicitudProcesando.set(null);
          this.solicitudesPendientes.update(list => list.filter(s => s.id !== solicitudId));
          this.exitoMsg.set('Solicitud rechazada.');
          setTimeout(() => this.exitoMsg.set(null), 3000);
        },
        error: (err) => {
          this.solicitudProcesando.set(null);
          this.errorMsg.set(err?.error?.error || err?.error?.mensaje || 'Error al rechazar la solicitud');
          setTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  formatearFechaSolicitud(fecha: string): string {
    try {
      const d = new Date(fecha);
      return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
    } catch {
      return fecha;
    }
  }

  // ============================================================
  // CONTACTOS / AMIGOS
  // ============================================================
  cargarContactos(): void {
    if (!this.estaLogueado) return;
    this.cargandoContactos.set(true);

    this.contactosService.listarContactos()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.contactos.set(data || []);
          this.cargandoContactos.set(false);
        },
        error: (err) => {
          console.error('Error cargando contactos:', err);
          this.cargandoContactos.set(false);
        }
      });
  }

  toggleContactosSelector(): void {
    this.showContactosSelector.update(v => !v);
    this.cerrarOtrosSelectores('contactos');
    if (this.showContactosSelector() && this.contactos().length === 0) {
      this.cargarContactos();
    }
  }

  eliminarContacto(usuarioId: number, nombre: string): void {
    if (!this.estaLogueado || this.contactoProcesando()) return;
    if (!confirm(`Eliminar a @${nombre} de tus contactos?`)) return;

    this.contactoProcesando.set(usuarioId);
    this.contactosService.eliminarContacto(usuarioId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.contactoProcesando.set(null);
          this.contactos.update(list => list.filter(c => c.id !== usuarioId));
          this.exitoMsg.set(`@${nombre} eliminado de contactos`);
          setTimeout(() => this.exitoMsg.set(null), 3000);
        },
        error: (err) => {
          this.contactoProcesando.set(null);
          this.errorMsg.set(err?.error?.error || 'Error al eliminar contacto');
          setTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  irAlChatContacto(usuarioId: number): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para chatear.');
      return;
    }

    // ✅ Verificamos si el chat privado está habilitado antes de navegar
    if (!this.chatHabilitado) {
      alert('El chat privado aún no está disponible. Estamos trabajando en ello.');
      return;
    }

    this.router.navigate(['/chat', usuarioId]);
  }

  irAPerfilContacto(usuarioId: number): void {
    this.router.navigate(['/usuario', usuarioId]);
  }

  // ============================================================
  // POSTS OCULTOS
  // ============================================================
  desbloquearPost(postId: number, titulo?: string): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para gestionar posts ocultos.');
      return;
    }
    this.postsOcultos.mostrar(postId);
    this.exitoMsg.set(`Post "${titulo || 'sin titulo'}" restaurado en tu feed`);
    setTimeout(() => this.exitoMsg.set(null), 3000);
  }

  formatearFechaOculto(fecha: number): string {
    const ahora = Date.now();
    const diffDias = Math.floor((ahora - fecha) / (1000 * 60 * 60 * 24));

    if (diffDias === 0) return 'hoy';
    if (diffDias === 1) return 'ayer';
    if (diffDias < 7) return `hace ${diffDias} dias`;

    return new Date(fecha).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
  }

  abrirModalOcultos(): void {
    if (this.cantidadOcultos() === 0) return;
    this.mostrarModalOcultos.set(true);
  }

  cerrarModalOcultos(): void {
    this.mostrarModalOcultos.set(false);
  }

  confirmarMostrarOcultos(): void {
    if (this.cantidadOcultos() === 0) {
      this.cerrarModalOcultos();
      return;
    }
    this.postsOcultos.mostrarTodos();
    this.cerrarModalOcultos();
    this.exitoMsg.set('Posts ocultos restaurados correctamente');
    setTimeout(() => this.exitoMsg.set(null), 3000);
  }

  // ============================================================
  // REFRESH
  // ============================================================
  recargarTodo(): void {
    if (!this.estaLogueado) {
      this.finishRefresh();
      return;
    }

    this.isRefreshing.set(true);

    this.cargarDatosUsuario();
    this.personalizacionStore.cargarPersonalizacion();
    this.personalizacionStore.cargarMarcos();
    this.personalizacionStore.cargarFondos();
    this.cargarBloqueados();
    this.cargarSolicitudesPendientes();
    this.cargarContactos();

    const user = this.authService.usuario();
    if (user) {
      this.formPerfil.patchValue({
        nombreUsuario: user.nombreUsuario,
        email: user.email,
        bio: user.bio || '',
      });
    }

    this.exitoMsg.set('Datos actualizados');
    setTimeout(() => this.exitoMsg.set(null), 2000);
    setTimeout(() => this.finishRefresh(), 600);
  }

  finishRefresh(): void {
    this.isRefreshing.set(false);
    this.pullDistance.set(0);
    this.pullOpacity.set(0);
  }

  // ============================================================
  // ELIMINAR CUENTA
  // ============================================================
  abrirModalEliminar(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para eliminar tu cuenta.');
      return;
    }
    this.confirmacionTexto.set('');
    this.mostrarModalEliminar.set(true);
  }

  cerrarModalEliminar(): void {
    this.mostrarModalEliminar.set(false);
    this.confirmacionTexto.set('');
  }

  confirmarEliminarCuenta(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para eliminar tu cuenta.');
      return;
    }
    if (this.confirmacionTexto().trim().toUpperCase() !== 'ELIMINAR') return;

    this.cargando.set(true);
    this.http.delete(`${environment.apiUrl}/usuarios/me`).subscribe({
      next: () => {
        this.cargando.set(false);
        this.cerrarModalEliminar();
        alert('Tu cuenta ha sido eliminada correctamente. Seras redirigido al inicio.');
        this.authService.logout();
      },
      error: (err) => {
        this.cargando.set(false);
        this.errorMsg.set('Error al eliminar la cuenta: ' + (err.error?.error || 'Intentalo de nuevo.'));
        setTimeout(() => this.errorMsg.set(null), 5000);
        this.cerrarModalEliminar();
      }
    });
  }

  // ============================================================
  // RELACIONES / BÚSQUEDA
  // ============================================================
  getEstadoRelacion(usuarioId: number): EstadoRelacion {
    if (this.esMiPropioPerfil(usuarioId)) return 'YO_MISMO';
    return this.estadosRelacion().get(usuarioId) || 'DESCONOCIDO';
  }

  sonContactos(usuarioId: number): boolean {
    return this.getEstadoRelacion(usuarioId) === 'CONTACTO';
  }

  yaEnvieSolicitud(usuarioId: number): boolean {
    const estado = this.getEstadoRelacion(usuarioId);
    return estado === 'SOLICITUD_ENVIADA' || this.solicitudEnviada() === usuarioId;
  }

  esMiPropioPerfil(usuarioId: number): boolean {
    return this.usuario()?.id === usuarioId;
  }

  private consultarEstadoRelacion(usuarioId: number): void {
    if (!this.chatHabilitado) return;
    if (this.estadosRelacion().has(usuarioId)) return;

    this.estadosRelacion.update(map => {
      const nuevo = new Map(map);
      nuevo.set(usuarioId, 'DESCONOCIDO');
      return nuevo;
    });

    this.chatService.sonContactos(usuarioId).pipe(
      takeUntil(this.destroy$),
      catchError(() => EMPTY)
    ).subscribe({
      next: (respuesta: any) => {
        let esContacto = false;
        if (typeof respuesta === 'boolean') esContacto = respuesta;
        else if (respuesta && typeof respuesta === 'object' && 'sonContactos' in respuesta) {
          esContacto = respuesta.sonContactos;
        }

        this.estadosRelacion.update(map => {
          const nuevo = new Map(map);
          nuevo.set(usuarioId, esContacto ? 'CONTACTO' : 'DESCONOCIDO');
          return nuevo;
        });
      }
    });
  }

  private onUsuariosEncontrados(usuarios: User[]): void {
    this.usuariosEncontrados.set(usuarios);
    this.usuarioBuscado.set(null);
    this.busquedaError.set(null);
    if (usuarios.length === 1) this.usuarioBuscado.set(usuarios[0]);

    usuarios
      .filter(u => u.id && !this.esMiPropioPerfil(u.id))
      .slice(0, MAX_CONSULTAS_RELACION)
      .forEach(u => this.consultarEstadoRelacion(u.id!));
  }

  irASeccion(seccion: SeccionActiva): void {
    this.seccionActiva.set(seccion);

    if (seccion === 'bloqueados') this.cargarBloqueados();
    if (seccion === 'solicitudes') this.cargarSolicitudesPendientes();
    if (seccion === 'contactos') this.cargarContactos();

    setTimeout(() => {
      const element = document.getElementById(seccion);
      if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }

  // ============================================================
  // BLOQUEADOS
  // ============================================================
  cargarBloqueados(): void {
    this.cargandoBloqueados.set(true);
    this.bloqueoService.listarBloqueados().subscribe({
      next: (data) => {
        this.bloqueados.set(data || []);
        this.cargandoBloqueados.set(false);
      },
      error: (err) => {
        console.error('Error al cargar bloqueados:', err);
        this.cargandoBloqueados.set(false);
      }
    });
  }

  desbloquear(usuarioId: number, nombreUsuario: string): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para gestionar bloqueados.');
      return;
    }
    if (!confirm(`Desbloquear a @${nombreUsuario}? Volveran a poder enviarse mensajes.`)) return;

    this.bloqueoService.desbloquear(usuarioId).subscribe({
      next: () => {
        this.exitoMsg.set(`@${nombreUsuario} desbloqueado correctamente`);
        setTimeout(() => this.exitoMsg.set(null), 3000);
        this.cargarBloqueados();
      },
      error: (err) => {
        this.errorMsg.set(err?.error?.error || 'Error al desbloquear');
        setTimeout(() => this.errorMsg.set(null), 3000);
      }
    });
  }

  formatearFecha(fecha: string | Date): string {
    const d = new Date(fecha);
    return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  // ============================================================
  // PERSONALIZACIÓN GLOBAL
  // ============================================================
  aplicarTemaGlobal(themeId: string): void {
    const html = document.documentElement;
    const body = document.body;

    const limpiar = (el: HTMLElement) => {
      el.removeAttribute('data-theme');
      Array.from(el.classList)
        .filter(c => c.startsWith('tema-'))
        .forEach(c => el.classList.remove(c));
    };

    limpiar(html);
    limpiar(body);

    const tema = themeId && themeId !== 'default' ? themeId : 'default';
    html.setAttribute('data-theme', tema);
    html.classList.add(`tema-${tema}`);
    body.setAttribute('data-theme', tema);
    body.classList.add(`tema-${tema}`);
  }

  aplicarMarcoGlobal(marcoId: string): void {
    const html = document.documentElement;
    const body = document.body;
    const marco = marcoId || 'none';
    html.setAttribute('data-marco', marco);
    body.setAttribute('data-marco', marco);
  }

  aplicarFondoGlobal(fondoId: string): void {
    const html = document.documentElement;
    const body = document.body;
    const fondo = fondoId || 'default';
    html.setAttribute('data-fondo', fondo);
    body.setAttribute('data-fondo', fondo);
  }

  // ============================================================
  // SELECTORES / TOGGLES
  // ============================================================
  toggleThemeSelector(): void {
    this.showThemeSelector.update(v => !v);
    this.cerrarOtrosSelectores('theme');
  }

  toggleFrameSelector(): void {
    this.showFrameSelector.update(v => !v);
    this.cerrarOtrosSelectores('frame');
  }

  toggleBackgroundSelector(): void {
    this.showBackgroundSelector.update(v => !v);
    this.cerrarOtrosSelectores('background');
  }

  toggleFontSizeSelector(): void {
    this.showFontSizeSelector.update(v => !v);
    this.cerrarOtrosSelectores('fontSize');
  }

  toggleOcultosSelector(): void {
    this.showOcultosSelector.update(v => !v);
    this.cerrarOtrosSelectores('ocultos');
  }

  toggleBloqueadosSelector(): void {
    this.showBloqueadosSelector.update(v => !v);
    this.cerrarOtrosSelectores('bloqueados');
  }

  private cerrarOtrosSelectores(
    excepto: 'theme' | 'frame' | 'background' | 'fontSize' | 'ocultos' | 'bloqueados' | 'solicitudes' | 'contactos'
  ): void {
    if (excepto !== 'theme') this.showThemeSelector.set(false);
    if (excepto !== 'frame') this.showFrameSelector.set(false);
    if (excepto !== 'background') this.showBackgroundSelector.set(false);
    if (excepto !== 'fontSize') this.showFontSizeSelector.set(false);
    if (excepto !== 'ocultos') this.showOcultosSelector.set(false);
    if (excepto !== 'bloqueados') this.showBloqueadosSelector.set(false);
    if (excepto !== 'solicitudes') this.showSolicitudesSelector.set(false);
    if (excepto !== 'contactos') this.showContactosSelector.set(false);
  }

  // ============================================================
  // FUENTE / ACCESIBILIDAD
  // ============================================================
  seleccionarTamanoFuente(valor: number): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el tamano de texto.');
      return;
    }
    this.personalizacionStore.setEscalaFuente(valor);
    this.exitoMsg.set(`Tamano de texto: ${this.personalizacionStore.etiquetaEscala()}`);
    setTimeout(() => this.exitoMsg.set(null), 2000);
  }

  esTamanoActivo(valor: number): boolean {
    return this.personalizacionStore.esPresetActivo(valor);
  }

  ajustarFuente(delta: number): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el tamano de texto.');
      return;
    }
    this.personalizacionStore.ajustarEscala(delta);
  }

  resetearFuente(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el tamano de texto.');
      return;
    }
    this.personalizacionStore.resetearEscala();
    this.exitoMsg.set('Tamano de texto restablecido');
    setTimeout(() => this.exitoMsg.set(null), 2000);
  }

  onSliderFuenteChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const valor = parseFloat(input.value);
    this.personalizacionStore.setEscalaFuente(valor);
  }

  onInputPorcentajeChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const valor = parseFloat(input.value) / 100;
    if (!isNaN(valor)) this.personalizacionStore.setEscalaFuente(valor);
  }

  // ============================================================
  // BÚSQUEDA DE USUARIOS
  // ============================================================
  onBusquedaChange(): void {
    const query = this.busquedaUsuario().trim();
    this.busquedaSubject.next(query.startsWith('@') ? query.substring(1) : query);
  }

  buscarUsuario(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para buscar usuarios.');
      return;
    }
    const query = this.busquedaUsuario().trim();
    if (!query) {
      this.busquedaError.set('Ingresa un nombre de usuario');
      return;
    }
    const username = query.startsWith('@') ? query.substring(1) : query;
    if (username.length < MIN_CARACTERES_BUSQUEDA) {
      this.busquedaError.set(`Escribe al menos ${MIN_CARACTERES_BUSQUEDA} caracteres`);
      return;
    }

    this.buscando.set(true);
    this.busquedaError.set(null);
    this.mostrandoResultados.set(true);

    this.userService.buscarUsuarios(username).pipe(
      catchError(() => of<User[]>([])),
      takeUntil(this.destroy$)
    ).subscribe({
      next: (usuarios: User[]) => {
        this.buscando.set(false);
        if (usuarios && usuarios.length > 0) {
          this.onUsuariosEncontrados(usuarios);
        } else {
          this.usuariosEncontrados.set([]);
          this.usuarioBuscado.set(null);
          this.busquedaError.set(`No se encontraron usuarios con "${username}"`);
        }
      },
      error: () => {
        this.buscando.set(false);
        this.usuariosEncontrados.set([]);
        this.busquedaError.set('Error al buscar usuarios');
      }
    });
  }

  limpiarBusqueda(): void {
    this.busquedaUsuario.set('');
    this.usuarioBuscado.set(null);
    this.usuariosEncontrados.set([]);
    this.busquedaError.set(null);
    this.mostrandoResultados.set(false);
    this.solicitudEnviada.set(null);
  }

  verPerfilUsuario(usuarioId: number | undefined): void {
    if (usuarioId) this.router.navigate(['/usuario', usuarioId]);
  }

  enviarMensaje(usuarioId: number | undefined): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para enviar mensajes.');
      return;
    }
    
    // ✅ Verificamos si el chat privado está habilitado antes de navegar
    if (!this.chatHabilitado) {
      alert('El chat privado aún no está disponible. Estamos trabajando en ello.');
      return;
    }

    if (usuarioId) this.router.navigate(['/chat', usuarioId]);
  }

  enviarSolicitud(usuarioId: number): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para enviar solicitudes.');
      return;
    }
    if (!usuarioId) return;

    this.enviandoSolicitud.set(true);
    this.userService.enviarSolicitudContacto(usuarioId).subscribe({
      next: () => {
        this.enviandoSolicitud.set(false);
        this.solicitudEnviada.set(usuarioId);
        this.estadosRelacion.update(map => {
          const nuevo = new Map(map);
          nuevo.set(usuarioId, 'SOLICITUD_ENVIADA');
          return nuevo;
        });
        this.exitoMsg.set('Solicitud de contacto enviada correctamente');
        setTimeout(() => {
          this.exitoMsg.set(null);
          this.solicitudEnviada.set(null);
        }, 3000);
      },
      error: (error) => {
        this.enviandoSolicitud.set(false);
        const mensaje = error.error?.mensaje || error.error?.error || 'Error al enviar solicitud';
        this.errorMsg.set(mensaje);
        setTimeout(() => this.errorMsg.set(null), 3000);
      }
    });
  }

  // ============================================================
  // PERSONALIZACIÓN
  // ============================================================
  seleccionarTheme(themeId: string): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el tema.');
      return;
    }
    this.usuarioSeleccionandoTema = true;
    this.selectedTheme.set(themeId);
    this.aplicarTemaGlobal(themeId);
  }

  seleccionarFrame(frameId: string): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el marco.');
      return;
    }
    this.usuarioSeleccionandoTema = true;
    this.selectedFrame.set(frameId);
    this.aplicarMarcoGlobal(frameId);
  }

  seleccionarBackground(bgId: string): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para cambiar el fondo.');
      return;
    }
    this.usuarioSeleccionandoTema = true;
    this.selectedBackground.set(bgId);
    this.aplicarFondoGlobal(bgId);
  }

  aplicarPersonalizacion(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para guardar tus preferencias.');
      return;
    }

    const temaId = this.selectedTheme();
    const marcoId = this.selectedFrame();
    const fondoId = this.selectedBackground();

    this.aplicarTemaGlobal(temaId);
    this.aplicarMarcoGlobal(marcoId);
    this.aplicarFondoGlobal(fondoId);

    this.cargando.set(true);

    this.personalizacionStore.guardarPersonalizacion(temaId, marcoId, fondoId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.cargando.set(false);
          this.usuarioSeleccionandoTema = false;
          this.exitoMsg.set('Personalizacion aplicada correctamente');
          setTimeout(() => this.exitoMsg.set(null), 3000);
          this.personalizacionStore.recargar();
        },
        error: (err) => {
          this.cargando.set(false);
          this.usuarioSeleccionandoTema = false;
          this.errorMsg.set(err?.error?.error || 'Error al guardar la personalizacion');
          setTimeout(() => this.errorMsg.set(null), 4000);
        }
      });
  }

  // ============================================================
  // PERFIL
  // ============================================================
  cargarDatosUsuario(): void {
    const user = this.usuario();
    if (user) {
      this.formPerfil.patchValue({
        nombreUsuario: user.nombreUsuario,
        email: user.email,
        bio: user.bio || '',
      });
    }
  }

  toggleEditarPerfil(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para editar tu perfil.');
      return;
    }
    this.editandoPerfil.update(v => !v);
    if (this.editandoPerfil()) this.cargarDatosUsuario();
  }

  guardarPerfil(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para guardar tu perfil.');
      return;
    }
    if (this.formPerfil.invalid) {
      this.formPerfil.markAllAsTouched();
      return;
    }

    const usuarioId = this.usuario()?.id;
    if (!usuarioId) {
      this.errorMsg.set('Usuario no identificado');
      return;
    }

    this.cargando.set(true);
    const data = this.formPerfil.getRawValue();

    this.userService.actualizarPerfil(usuarioId, {
      nombreUsuario: data.nombreUsuario!,
      email: data.email!,
      bio: data.bio || ''
    }).subscribe({
      next: (usuarioActualizado) => {
        this.authService.usuario.set(usuarioActualizado);
        this.cargando.set(false);
        this.exitoMsg.set('Perfil actualizado correctamente');
        this.editandoPerfil.set(false);
        setTimeout(() => this.exitoMsg.set(null), 3000);
      },
      error: (err) => {
        console.error('Error al actualizar perfil:', err);
        this.cargando.set(false);
        this.errorMsg.set(err?.error?.error || 'Error al actualizar el perfil');
        setTimeout(() => this.errorMsg.set(null), 4000);
      }
    });
  }

  async subirFotoPerfil(event: Event): Promise<void> {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para subir una foto de perfil.');
      (event.target as HTMLInputElement).value = '';
      return;
    }
    const input = event.target as HTMLInputElement;
    const archivoOriginal = input.files?.[0];
    if (!archivoOriginal) return;

    if (!archivoOriginal.type.startsWith('image/')) {
      this.errorMsg.set('Solo se permiten imagenes');
      setTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    if (archivoOriginal.size > 10 * 1024 * 1024) {
      this.errorMsg.set('La imagen no debe superar los 10MB');
      setTimeout(() => this.errorMsg.set(null), 3000);
      input.value = '';
      return;
    }

    try {
      const archivoLimpio = await this.imageSanitizer.limpiarFotoPerfil(archivoOriginal);
      this.cargando.set(true);

      this.personalizacionService.subirFotoPerfil(archivoLimpio).subscribe({
        next: (data) => {
          const user = this.usuario();
          if (user) this.authService.usuario.set({ ...user, fotoPerfilUrl: data.fotoPerfilUrl });
          this.exitoMsg.set('Foto de perfil actualizada');
          this.cargando.set(false);
          this.personalizacionStore.recargar();
          setTimeout(() => this.exitoMsg.set(null), 3000);
        },
        error: () => {
          this.errorMsg.set('Error al subir la foto');
          this.cargando.set(false);
          setTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
    } catch (error) {
      console.error('Error al procesar imagen:', error);
      this.errorMsg.set('Error al procesar la imagen');
      setTimeout(() => this.errorMsg.set(null), 3000);
    } finally {
      input.value = '';
    }
  }

  getInitials(nombre: string): string {
    return nombre?.charAt(0)?.toUpperCase() || '?';
  }

  // ============================================================
  // NAVEGACIÓN
  // ============================================================
  irChat(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para entrar al chat.');
      return;
    }
    // ✅ Verificamos si el chat privado está habilitado antes de navegar
    if (!this.chatHabilitado) {
      alert('El chat privado aún no está disponible. Estamos trabajando en ello.');
      return;
    }
    this.router.navigate(['/chat']);
  }

  irPerfil(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para ver tu perfil.');
      return;
    }
    this.router.navigate(['/perfil']);
  }

  irHistorial(): void {
    if (!this.estaLogueado) {
      this.abrirAvisoLogin('Debes registrarte para ver tu historial.');
      return;
    }
    this.router.navigate(['/mis-publicaciones']);
  }

  abrirAyudaAtajos(): void {
    this.shortcuts.mostrarAyuda.set(true);
  }
}