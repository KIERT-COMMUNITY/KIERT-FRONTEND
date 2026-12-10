// src/app/features/biblioteca/biblioteca.component.ts
import {
  Component, signal, computed, inject, OnInit, OnDestroy, HostListener, isDevMode
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';

import { BibliotecaService } from '../../../core/services/biblioteca.service';
import { RecursoBiblioteca, HistorialRecurso } from '../../../core/models/biblioteca.model';
import { PersonalizacionStore } from '../../../core/services/personalizacion-store.service';
import { AuthService } from '../../../core/services/auth.service';
import { AvisoLoginComponent } from '../../../shared/components/aviso-login/aviso-login.component';
import {
  safeUrl, isSafeExternalUrl, openExternalSafe, safeClassToken
} from '../../../shared/utils/url-sanitizer';

interface CategoriaInfo {
  id: string;
  label: string;
  count: number;
  color: string;
}

type TipoVista = 'todos' | 'recursos' | 'repositorios';

@Component({
  selector: 'kiert-biblioteca',
  standalone: true,
  imports: [CommonModule, FormsModule, AvisoLoginComponent],
  templateUrl: './biblioteca.component.html',
  styleUrl: './biblioteca.component.scss'
})
export class BibliotecaComponent implements OnInit, OnDestroy {
  private bibliotecaService = inject(BibliotecaService);
  public personalizacionStore = inject(PersonalizacionStore);
  private authService = inject(AuthService);
  private router = inject(Router);

  private readonly destroy$ = new Subject<void>();
  private timeouts = new Set<ReturnType<typeof setTimeout>>();

  recursos = signal<RecursoBiblioteca[]>([]);
  categoriaSeleccionada = signal<string>('todas');
  busqueda = signal<string>('');

  // ============================================================
  // FILTRO TIPO: TODOS / RECURSOS / REPOSITORIOS
  // ============================================================
  tipoVista = signal<TipoVista>('todos');

  cargando = signal(true);
  errorMsg = signal<string | null>(null);
  vista = signal<'grid' | 'lista'>('grid');

  mostrarAvisoLogin = signal(false);
  dropdownCategoriaAbierto = signal(false);

  destacadosExpandidos = signal(false);
  destacadosPorPagina = 4;

  mostrarAvisoEnlace = signal(false);
  enlaceAAbrir = signal<{ url: string; titulo: string } | null>(null);

  mostrarAvisoSeguridad = signal(true);
  contadorSeguridad = signal(5);
  private avisoSeguridadInterval: ReturnType<typeof setInterval> | null = null;

  mostrarModalHistorial = signal(false);
  historialRecurso = signal<HistorialRecurso[]>([]);
  cargandoHistorial = signal(false);
  historialTitulo = signal<string>('');

  mostrarModalHistorialGlobal = signal(false);
  historialGlobal = signal<HistorialRecurso[]>([]);
  cargandoHistorialGlobal = signal(false);

  mostrarConfirmSalir = signal(false);

  get temaClaseSeguro(): string {
    return safeClassToken(this.personalizacionStore.temaId(), 'default');
  }

  get estaLogueado(): boolean {
    return this.authService.estaLogueado();
  }

  // ============================================================
  // COMPUTED
  // ============================================================
  categoriasDisponibles = computed<CategoriaInfo[]>(() => {
    const recursos = this.recursos();
    if (recursos.length === 0) return [];

    const conteo = new Map<string, number>();
    for (const r of recursos) {
      const cat = safeClassToken(r.categoria, 'otro');
      conteo.set(cat, (conteo.get(cat) || 0) + 1);
    }

    return Array.from(conteo.entries())
      .map(([id, count]) => ({
        id,
        label: this.formatearCategoria(id),
        count,
        color: this.getColorCategoria(id)
      }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.label.localeCompare(b.label);
      });
  });

  totalCategorias = computed(() => this.categoriasDisponibles().length);

  // Contadores para las tabs
  totalRecursos = computed(() => this.recursos().length);
  totalDeUsuarios = computed(() => this.recursos().filter(r => r.esUsuario).length);
  totalRepositorios = computed(() =>
    this.recursos().filter(r => r.esRepositorio === true).length
  );
  totalRecursosNoRepo = computed(() =>
    this.recursos().filter(r => r.esRepositorio !== true).length
  );

  // ============================================================
  // DESTACADOS — filtrados también por tipoVista
  // ============================================================
  destacadosMostrados = computed(() => {
    let todos = this.recursos().filter(r => r.destacado);
    if (this.tipoVista() === 'repositorios') {
      todos = todos.filter(r => r.esRepositorio === true);
    } else if (this.tipoVista() === 'recursos') {
      todos = todos.filter(r => r.esRepositorio !== true);
    }
    if (this.destacadosExpandidos()) return todos;
    return todos.slice(0, this.destacadosPorPagina);
  });

  destacadosOcultos = computed(() => {
    let total = this.recursos().filter(r => r.destacado);
    if (this.tipoVista() === 'repositorios') {
      total = total.filter(r => r.esRepositorio === true);
    } else if (this.tipoVista() === 'recursos') {
      total = total.filter(r => r.esRepositorio !== true);
    }
    return Math.max(0, total.length - this.destacadosMostrados().length);
  });

  toggleDestacados(): void {
    this.destacadosExpandidos.update(v => !v);
  }

  // ============================================================
  // RECURSOS FILTRADOS (incluye filtro de tipo)
  // ============================================================
  recursosExpandidos = signal(false);
  recursosPorPagina = 8;

  recursosFiltradosComputed = computed(() => {
    let resultado = this.recursos();
    const tipo = this.tipoVista();
    const categoria = this.categoriaSeleccionada();
    const query = this.busqueda().toLowerCase().trim();

    // Filtro por tipo
    if (tipo === 'repositorios') {
      resultado = resultado.filter(r => r.esRepositorio === true);
    } else if (tipo === 'recursos') {
      resultado = resultado.filter(r => r.esRepositorio !== true);
    }

    // Filtro por categoría
    if (categoria !== 'todas') {
      resultado = resultado.filter(r => safeClassToken(r.categoria, 'otro') === categoria);
    }

    // Filtro por búsqueda
    if (query) {
      resultado = resultado.filter(r =>
        r.titulo?.toLowerCase().includes(query) ||
        r.descripcion?.toLowerCase().includes(query) ||
        r.tags?.some(tag => tag.toLowerCase().includes(query)) ||
        r.subcategoria?.toLowerCase().includes(query) ||
        r.autor?.toLowerCase().includes(query) ||
        r.plataforma?.toLowerCase().includes(query) ||
        r.usuarioNombre?.toLowerCase().includes(query) ||
        r.repoOwner?.toLowerCase().includes(query) ||
        r.repoName?.toLowerCase().includes(query) ||
        r.repoLenguaje?.toLowerCase().includes(query)
      );
    }
    return resultado;
  });

  recursosMostrados = computed(() => {
    const filtrados = this.recursosFiltradosComputed();
    if (this.recursosExpandidos()) return filtrados;
    return filtrados.slice(0, this.recursosPorPagina);
  });

  recursosOcultos = computed(() => {
    const total = this.recursosFiltradosComputed().length;
    return Math.max(0, total - this.recursosMostrados().length);
  });

  toggleRecursos(): void {
    this.recursosExpandidos.update(v => !v);
  }

  // ============================================================
  // CAMBIAR TIPO DE VISTA
  // ============================================================
  cambiarTipoVista(tipo: TipoVista): void {
    this.tipoVista.set(tipo);
    this.recursosExpandidos.set(false);
    this.destacadosExpandidos.set(false);
  }

  mostrarModal = signal(false);
  modoEdicion = signal(false);
  recursoEditandoId = signal<number | null>(null);
  hayCambiosSinGuardar = signal(false);

  formTitulo = signal('');
  formDescripcion = signal('');
  formUrl = signal('');
  formCategoria = signal<string>('curso');
  formSubcategoria = signal('');
  formAutor = signal('');
  formPlataforma = signal('');
  formDuracion = signal('');
  formNivel = signal<string>('');
  formTags = signal('');
  formDestacado = signal(false);
  formError = signal<string | null>(null);

  // Campos de repositorio en el formulario
  formEsRepositorio = signal(false);
  formRepoOwner = signal('');
  formRepoName = signal('');
  formRepoLenguaje = signal('');
  formRepoEstrellas = signal<number | null>(null);
  formRepoForks = signal<number | null>(null);

  recursoAEliminar = signal<RecursoBiblioteca | null>(null);
  eliminandoRecurso = signal(false);

  ngOnInit(): void {
    this.cargarRecursos();
    this.iniciarAvisoSeguridad();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.timeouts.forEach(t => clearTimeout(t));
    this.timeouts.clear();
    if (this.avisoSeguridadInterval) {
      clearInterval(this.avisoSeguridadInterval);
      this.avisoSeguridadInterval = null;
    }
  }

  private safeTimeout(fn: () => void, ms: number): void {
    const id = setTimeout(() => { this.timeouts.delete(id); fn(); }, ms);
    this.timeouts.add(id);
  }

  private iniciarAvisoSeguridad(): void {
    this.mostrarAvisoSeguridad.set(true);
    this.contadorSeguridad.set(5);

    if (this.avisoSeguridadInterval) clearInterval(this.avisoSeguridadInterval);

    this.avisoSeguridadInterval = setInterval(() => {
      this.contadorSeguridad.update(c => c - 1);
      if (this.contadorSeguridad() <= 0) {
        this.cerrarAvisoSeguridad();
      }
    }, 1000);
  }

  cerrarAvisoSeguridad(): void {
    this.mostrarAvisoSeguridad.set(false);
    if (this.avisoSeguridadInterval) {
      clearInterval(this.avisoSeguridadInterval);
      this.avisoSeguridadInterval = null;
    }
  }

  cargarRecursos(): void {
    this.cargando.set(true);
    this.errorMsg.set(null);

    this.bibliotecaService.obtenerTodos()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.recursos.set(Array.isArray(data) ? data : []);
          this.cargando.set(false);
        },
        error: (err) => {
          if (isDevMode()) console.error('Error al cargar recursos:', err);
          this.errorMsg.set('Error al cargar los recursos');
          this.recursos.set([]);
          this.cargando.set(false);
        }
      });
  }

  contarPorCategoria(categoria: string): number {
    if (categoria === 'todas') return this.recursosFiltradosComputed().length;
    const safeCat = safeClassToken(categoria, 'otro');
    return this.recursos().filter(r => safeClassToken(r.categoria, 'otro') === safeCat).length;
  }

  toggleDropdownCategoria(event: Event): void {
    event.stopPropagation();
    this.dropdownCategoriaAbierto.update(v => !v);
  }

  seleccionarCategoria(categoria: string): void {
    this.categoriaSeleccionada.set(safeClassToken(categoria, 'todas'));
    this.dropdownCategoriaAbierto.set(false);
    this.recursosExpandidos.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.dropdownCategoriaAbierto()) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const clickedInside = target.closest('.dropdown-categoria');
    if (!clickedInside) {
      this.dropdownCategoriaAbierto.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.dropdownCategoriaAbierto()) this.dropdownCategoriaAbierto.set(false);
    if (this.mostrarAvisoEnlace()) this.cerrarAvisoEnlace();
    if (this.mostrarAvisoSeguridad()) this.cerrarAvisoSeguridad();
    if (this.mostrarAvisoLogin()) this.cerrarAvisoLogin();
    if (this.mostrarModalHistorial()) this.cerrarHistorial();
    if (this.mostrarModalHistorialGlobal()) this.cerrarHistorialGlobal();
    if (this.mostrarConfirmSalir()) this.cancelarSalir();
    if (this.mostrarModal()) this.cerrarModal();
  }

  buscarRecursos(): void {
    this.recursosExpandidos.set(false);
  }

  limpiarFiltros(): void {
    this.categoriaSeleccionada.set('todas');
    this.busqueda.set('');
    this.tipoVista.set('todos');
    this.dropdownCategoriaAbierto.set(false);
    this.recursosExpandidos.set(false);
    this.destacadosExpandidos.set(false);
  }

  cambiarVista(vista: 'grid' | 'lista'): void {
    this.vista.set(vista);
  }

  irALogin(): void {
    this.mostrarAvisoLogin.set(false);
    this.router.navigate(['/login'], { queryParams: { returnUrl: '/biblioteca' } });
  }

  cerrarAvisoLogin(): void {
    this.mostrarAvisoLogin.set(false);
  }

  esDominioConfiable(url: string): boolean {
    return isSafeExternalUrl(url);
  }

  getDominio(url: string): string {
    if (!url) return '';
    const safe = safeUrl(url);
    if (!safe) return '';
    try {
      const host = new URL(safe).hostname;
      return host.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  abrirEnlace(url: string, titulo?: string): void {
    const safe = safeUrl(url);
    if (!safe) {
      this.errorMsg.set('Enlace no valido');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    if (isSafeExternalUrl(safe)) {
      openExternalSafe(safe);
      return;
    }
    this.errorMsg.set('El enlace no es seguro.');
    this.safeTimeout(() => this.errorMsg.set(null), 3000);
  }

  confirmarAbrirEnlace(): void {
    const enlace = this.enlaceAAbrir();
    if (!enlace) return;
    if (!isSafeExternalUrl(enlace.url)) {
      this.errorMsg.set('Enlace no permitido');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      this.cerrarAvisoEnlace();
      return;
    }
    openExternalSafe(enlace.url);
    this.cerrarAvisoEnlace();
  }

  cerrarAvisoEnlace(): void {
    this.mostrarAvisoEnlace.set(false);
    this.enlaceAAbrir.set(null);
  }

  scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ============================================================
  // DETECTAR GITHUB EN URL (auto-rellenar campos del repo)
  // ============================================================
  detectarRepositorioEnUrl(url: string): void {
    if (!url) {
      this.formEsRepositorio.set(false);
      return;
    }
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'github.com') {
        this.formEsRepositorio.set(false);
        return;
      }
      const partes = u.pathname.split('/').filter(Boolean);
      if (partes.length >= 2) {
        this.formEsRepositorio.set(true);
        this.formRepoOwner.set(partes[0]);
        this.formRepoName.set(partes[1].replace(/\.git$/, ''));
        if (!this.formPlataforma()) this.formPlataforma.set('GitHub');
        // Sugerir título si está vacío
        if (!this.formTitulo()) {
          this.formTitulo.set(`${partes[0]}/${partes[1].replace(/\.git$/, '')}`);
        }
      }
    } catch {
      // URL inválida, no hacer nada
    }
  }

  onUrlChange(valor: string): void {
    this.formUrl.set(valor);
    this.marcarCambios();
    this.detectarRepositorioEnUrl(valor);
  }

  // ============================================================
  // MODAL CREAR/EDITAR
  // ============================================================
  abrirModalAgregar(): void {
    if (!this.estaLogueado) {
      this.mostrarAvisoLogin.set(true);
      return;
    }
    this.modoEdicion.set(false);
    this.recursoEditandoId.set(null);
    this.hayCambiosSinGuardar.set(false);
    this.limpiarFormulario();
    this.mostrarModal.set(true);
  }

  abrirModalEditar(recurso: RecursoBiblioteca, event?: Event): void {
    event?.stopPropagation();
    if (!this.estaLogueado) {
      this.mostrarAvisoLogin.set(true);
      return;
    }
    if (!this.esRecursoDeUsuario(recurso)) {
      this.errorMsg.set('No puedes editar un recurso que no te pertenece');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }

    this.modoEdicion.set(true);
    this.recursoEditandoId.set(typeof recurso.id === 'number' ? recurso.id : null);
    this.hayCambiosSinGuardar.set(false);
    this.formTitulo.set(recurso.titulo || '');
    this.formDescripcion.set(recurso.descripcion || '');
    this.formUrl.set(recurso.url || '');
    this.formCategoria.set(safeClassToken(recurso.categoria, 'curso'));
    this.formSubcategoria.set(recurso.subcategoria || '');
    this.formAutor.set(recurso.autor || '');
    this.formPlataforma.set(recurso.plataforma || '');
    this.formDuracion.set(recurso.duracion || '');
    this.formNivel.set((recurso.nivel as string) || '');
    this.formTags.set((recurso.tags || []).join(', '));
    this.formDestacado.set(!!recurso.destacado);

    // Repositorio
    this.formEsRepositorio.set(!!recurso.esRepositorio);
    this.formRepoOwner.set(recurso.repoOwner || '');
    this.formRepoName.set(recurso.repoName || '');
    this.formRepoLenguaje.set(recurso.repoLenguaje || '');
    this.formRepoEstrellas.set(recurso.repoEstrellas ?? null);
    this.formRepoForks.set(recurso.repoForks ?? null);

    this.formError.set(null);
    this.mostrarModal.set(true);
  }

  marcarCambios(): void {
    this.hayCambiosSinGuardar.set(true);
  }

  cerrarModal(): void {
    if (this.hayCambiosSinGuardar()) {
      this.mostrarConfirmSalir.set(true);
      return;
    }
    this.mostrarModal.set(false);
    this.hayCambiosSinGuardar.set(false);
    this.limpiarFormulario();
  }

  confirmarSalirSinGuardar(): void {
    this.mostrarConfirmSalir.set(false);
    this.hayCambiosSinGuardar.set(false);
    this.mostrarModal.set(false);
    this.limpiarFormulario();
  }

  cancelarSalir(): void {
    this.mostrarConfirmSalir.set(false);
  }

  limpiarFormulario(): void {
    this.formTitulo.set('');
    this.formDescripcion.set('');
    this.formUrl.set('');
    this.formCategoria.set('curso');
    this.formSubcategoria.set('');
    this.formAutor.set('');
    this.formPlataforma.set('');
    this.formDuracion.set('');
    this.formNivel.set('');
    this.formTags.set('');
    this.formDestacado.set(false);
    this.formEsRepositorio.set(false);
    this.formRepoOwner.set('');
    this.formRepoName.set('');
    this.formRepoLenguaje.set('');
    this.formRepoEstrellas.set(null);
    this.formRepoForks.set(null);
    this.formError.set(null);
    this.hayCambiosSinGuardar.set(false);
  }

  // ============================================================
  // GUARDAR
  // ============================================================
  guardarRecurso(): void {
    if (!this.estaLogueado) {
      this.mostrarAvisoLogin.set(true);
      return;
    }

    const titulo = this.formTitulo().trim();
    const urlRaw = this.formUrl().trim();
    const descripcion = this.formDescripcion().trim();

    if (!titulo) { this.formError.set('El titulo es obligatorio'); return; }
    if (titulo.length > 200) { this.formError.set('El titulo no puede superar 200 caracteres'); return; }
    if (!urlRaw) { this.formError.set('La URL es obligatoria'); return; }
    if (urlRaw.length > 2048) { this.formError.set('La URL no puede superar 2048 caracteres'); return; }
    if (!urlRaw.startsWith('https://')) { this.formError.set('La URL debe comenzar con https://'); return; }
    if (!isSafeExternalUrl(urlRaw)) { this.formError.set('La URL no es valida (solo http/https)'); return; }
    if (descripcion.length > 1000) { this.formError.set('La descripcion no puede superar 1000 caracteres'); return; }

    const nivelRaw = this.formNivel();
    const nivelesPermitidos = ['', 'principiante', 'intermedio', 'avanzado'];
    const nivel = nivelesPermitidos.includes(nivelRaw) ? nivelRaw : '';

    const tagsArray = this.formTags()
      .split(',')
      .map(t => t.trim().slice(0, 30))
      .filter(t => t.length > 0)
      .slice(0, 10);

    const datos: any = {
      titulo,
      descripcion: descripcion || undefined,
      url: urlRaw,
      categoria: safeClassToken(this.formCategoria(), 'otro'),
      subcategoria: this.formSubcategoria().trim().slice(0, 100) || undefined,
      autor: this.formAutor().trim().slice(0, 100) || undefined,
      plataforma: this.formPlataforma().trim().slice(0, 100) || undefined,
      duracion: this.formDuracion().trim().slice(0, 50) || undefined,
      nivel: nivel || undefined,
      tags: tagsArray.length > 0 ? tagsArray : undefined,
      destacado: this.formDestacado(),
      esRepositorio: this.formEsRepositorio(),
      repoOwner: this.formRepoOwner().trim().slice(0, 150) || undefined,
      repoName: this.formRepoName().trim().slice(0, 150) || undefined,
      repoLenguaje: this.formRepoLenguaje().trim().slice(0, 50) || undefined,
      repoEstrellas: this.formRepoEstrellas() ?? undefined,
      repoForks: this.formRepoForks() ?? undefined,
    };

    this.ejecutarGuardado(datos);
  }

  private ejecutarGuardado(datos: any): void {
    const op$ = (this.modoEdicion() && this.recursoEditandoId() !== null)
      ? this.bibliotecaService.actualizarRecursoUsuario(this.recursoEditandoId()!, datos)
      : this.bibliotecaService.agregarRecursoUsuario(datos);

    op$.pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.hayCambiosSinGuardar.set(false);
        this.mostrarModal.set(false);
        this.limpiarFormulario();
        this.cargarRecursos();
      },
      error: (err) => {
        console.error('Error al guardar - status:', err.status);

        if (err.status === 403) {
          this.formError.set('No tienes permiso para modificar este recurso');
          this.safeTimeout(() => {
            this.mostrarModal.set(false);
            this.limpiarFormulario();
          }, 2000);
          return;
        }
        if (err.status === 404) {
          this.formError.set('El recurso ya no existe');
          return;
        }

        let mensaje = 'No se pudo guardar el recurso';
        if (err?.error?.mensaje) mensaje = String(err.error.mensaje);
        else if (err?.error?.message) mensaje = String(err.error.message);
        else if (err?.error?.error) mensaje = String(err.error.error);
        if (err.status === 400) mensaje = 'Datos invalidos: ' + mensaje;
        this.formError.set(mensaje);
      }
    });
  }

  // ============================================================
  // ELIMINAR
  // ============================================================
  confirmarEliminar(recurso: RecursoBiblioteca, event?: Event): void {
    event?.stopPropagation();
    if (!this.estaLogueado) { this.mostrarAvisoLogin.set(true); return; }
    if (!this.esRecursoDeUsuario(recurso)) {
      this.errorMsg.set('No puedes eliminar un recurso que no te pertenece');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    this.recursoAEliminar.set(recurso);
  }

  cancelarEliminar(): void {
    if (this.eliminandoRecurso()) return;
    this.recursoAEliminar.set(null);
  }

  eliminarRecurso(): void {
    const recurso = this.recursoAEliminar();
    if (!recurso) return;

    if (!this.esRecursoDeUsuario(recurso)) {
      this.recursoAEliminar.set(null);
      this.errorMsg.set('No puedes eliminar un recurso que no te pertenece');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }

    this.eliminandoRecurso.set(true);
    this.bibliotecaService.eliminarRecursoUsuario(recurso.id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.eliminandoRecurso.set(false);
          this.recursoAEliminar.set(null);
          this.cargarRecursos();
        },
        error: (err) => {
          this.eliminandoRecurso.set(false);
          this.recursoAEliminar.set(null);
          if (err.status === 403) {
            this.errorMsg.set('No tienes permiso para eliminar este recurso');
          } else {
            this.errorMsg.set('No se pudo eliminar el recurso');
          }
          this.safeTimeout(() => this.errorMsg.set(null), 3000);
        }
      });
  }

  // ============================================================
  // HISTORIAL
  // ============================================================
  abrirHistorial(recurso: RecursoBiblioteca, event?: Event): void {
    event?.stopPropagation();
    if (!this.estaLogueado) { this.mostrarAvisoLogin.set(true); return; }
    if (!this.esRecursoDeUsuario(recurso)) {
      this.errorMsg.set('No puedes ver el historial de un recurso ajeno');
      this.safeTimeout(() => this.errorMsg.set(null), 3000);
      return;
    }
    this.historialTitulo.set(recurso.titulo);
    this.historialRecurso.set([]);
    this.cargandoHistorial.set(true);
    this.mostrarModalHistorial.set(true);
    this.bibliotecaService.obtenerHistorial(recurso.id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.historialRecurso.set(data);
          this.cargandoHistorial.set(false);
        },
        error: (err) => {
          this.cargandoHistorial.set(false);
          if (err.status === 403) {
            this.cerrarHistorial();
            this.errorMsg.set('No tienes permiso para ver este historial');
            this.safeTimeout(() => this.errorMsg.set(null), 3000);
          }
        }
      });
  }

  cerrarHistorial(): void {
    this.mostrarModalHistorial.set(false);
    this.historialRecurso.set([]);
    this.historialTitulo.set('');
  }

  abrirHistorialGlobal(): void {
    if (!this.estaLogueado) { this.mostrarAvisoLogin.set(true); return; }
    this.historialGlobal.set([]);
    this.cargandoHistorialGlobal.set(true);
    this.mostrarModalHistorialGlobal.set(true);
    this.bibliotecaService.obtenerHistorialUsuario().pipe(takeUntil(this.destroy$)).subscribe({
      next: (data) => {
        const ordenado = [...data].sort((a, b) => new Date(b.fechaAccion).getTime() - new Date(a.fechaAccion).getTime());
        this.historialGlobal.set(ordenado);
        this.cargandoHistorialGlobal.set(false);
      },
      error: () => { this.cargandoHistorialGlobal.set(false); }
    });
  }

  cerrarHistorialGlobal(): void {
    this.mostrarModalHistorialGlobal.set(false);
    this.historialGlobal.set([]);
  }

  irARecursoDesdeHistorial(item: HistorialRecurso): void {
    if (item.accion === 'ELIMINAR') return;
    this.cerrarHistorialGlobal();
    this.cargarRecursos();
    if (!item.recursoId) return;
    const recurso = this.recursos().find(r => r.id === item.recursoId);
    if (recurso) this.abrirModalEditar(recurso);
  }

  eliminarDesdeHistorial(item: HistorialRecurso, event: Event): void {
    event.stopPropagation();
    if (!this.estaLogueado) { this.mostrarAvisoLogin.set(true); return; }
    if (!item.recursoId || item.accion === 'ELIMINAR') return;
    const recurso = this.recursos().find(r => r.id === item.recursoId);
    if (recurso) { this.cerrarHistorialGlobal(); this.recursoAEliminar.set(recurso); }
  }

  formatearFechaHistorial(fecha: string): string {
    if (!fecha) return '';
    try {
      const d = new Date(fecha);
      return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch { return fecha; }
  }

  formatearResumenHistorial(item: HistorialRecurso): string {
    const jsonStr = item.datosNuevos || item.datosAnteriores;
    if (!jsonStr) return '';
    try {
      const datos = JSON.parse(jsonStr);
      const partes: string[] = [];
      if (datos.titulo) partes.push(`"${datos.titulo}"`);
      if (datos.url) { let url = String(datos.url); if (url.length > 60) url = url.slice(0, 60) + '...'; partes.push(`-> ${url}`); }
      return partes.length > 0 ? partes.join(' ') : 'Sin datos relevantes';
    } catch { return jsonStr.slice(0, 100); }
  }

  // ============================================================
  // ICONOS Y COLORES
  // ============================================================
  getIconoCategoria(categoria: string): string {
    const key = safeClassToken(categoria, 'libro');
    const iconos: Record<string, string> = {
      'certificacion': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
      'curso': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/></svg>',
      'video': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>',
      'articulo': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
      'herramienta': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
      'libro': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/><line x1="8" y1="15" x2="12" y2="15"/></svg>',
      'idiomas': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
      'entretenimiento': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8"/><path d="M2 8l3-5h14l3 5"/><path d="M6 12h.01"/><path d="M10 12h.01"/><path d="M14 12h.01"/><path d="M18 12h.01"/><path d="M6 16h.01"/><path d="M10 16h.01"/><path d="M14 16h.01"/><path d="M18 16h.01"/></svg>',
      'juego': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="15" y1="13" x2="15.01" y2="13"/><line x1="18" y1="11" x2="18.01" y2="11"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.152A4 4 0 0 0 17.32 5z"/></svg>',
      'desarrollo': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
      'recurso': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
      'otro': '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>'
    };
    return iconos[key] || iconos['libro'];
  }

  getColorCategoria(categoria: string): string {
    const key = safeClassToken(categoria, 'otro');
    const colores: Record<string, string> = {
      'certificacion': '#f9ca24',
      'curso': '#2dd4bf',
      'video': '#ff6b6b',
      'articulo': '#58a6ff',
      'herramienta': '#6c5ce7',
      'libro': '#fd79a8',
      'idiomas': '#feca57',
      'entretenimiento': '#a29bfe',
      'juego': '#ff9f7a',
      'desarrollo': '#58a6ff',
      'recurso': '#55efc4',
      'otro': '#8b98a5'
    };
    return colores[key] || '#8b98a5';
  }

  formatearCategoria(categoria: string): string {
    if (!categoria) return '';
    if (categoria === 'todas') return 'Todas';
    const safe = safeClassToken(categoria, '');
    if (!safe) return '';
    return safe.charAt(0).toUpperCase() + safe.slice(1);
  }

  formatearNumero(n: number | null | undefined): string {
    if (n === null || n === undefined) return '0';
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }

  esRecursoDeUsuario(recurso: RecursoBiblioteca): boolean {
    if (!recurso?.esUsuario) return false;
    const usuarioActual = this.authService.usuario();
    if (!usuarioActual?.id) return false;
    if (recurso.usuarioId !== undefined && recurso.usuarioId !== null) {
      return Number(recurso.usuarioId) === Number(usuarioActual.id);
    }
    return false;
  }

  getNombreAutor(recurso: RecursoBiblioteca): string {
    return recurso.usuarioNombre || 'Usuario anonimo';
  }
}