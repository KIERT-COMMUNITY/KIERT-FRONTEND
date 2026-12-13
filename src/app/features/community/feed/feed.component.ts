// src/app/features/community/feed/feed.component.ts
import {
  Component, OnInit, OnDestroy, signal, computed, inject, isDevMode, HostListener
} from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Subject, takeUntil, map, Observable } from 'rxjs';

import { PostService } from '../../../core/services/post.service';
import { AuthService } from '../../../core/services/auth.service';
import { PostsOcultosService } from '../../../core/services/posts-ocultos.service';
import { InteresService } from '../../../core/services/interes.service';
import { Post } from '../../../core/models/post.model';
import { PostCardComponent } from '../../../shared/components/post-card/post-card.component';
import { AvisoLoginComponent } from '../../../shared/components/aviso-login/aviso-login.component';

@Component({
  selector: 'kiert-feed',
  standalone: true,
  imports: [PostCardComponent, CommonModule, AvisoLoginComponent],
  templateUrl: './feed.component.html',
  styleUrl: './feed.component.scss',
})
export class FeedComponent implements OnInit, OnDestroy {
  private postService = inject(PostService);
  private authService = inject(AuthService);
  private postsOcultos = inject(PostsOcultosService);
  private interesService = inject(InteresService);
  private router = inject(Router);

  // ===== CICLO DE VIDA =====
  private readonly destroy$ = new Subject<void>();
  private timeouts = new Set<ReturnType<typeof setTimeout>>();

  // ===== ESTADO =====
  posts = signal<Post[]>([]);
  cargando = signal(true);
  errorMsg = signal<string | null>(null);

  postsVisibles = computed(() => this.postsOcultos.filtrar(this.posts()));
  totalOcultos = computed(() => this.postsOcultos.total());

  mostrarAvisoLogin = signal(false);
  mensajeAvisoLogin = signal('Debes registrarte para publicar en la comunidad.');

  // ===== INTERESES =====
  tieneIntereses = signal(false);
  verificandoIntereses = signal(true);

  // ===== MENÚ DESPLEGABLE =====
  menuAbierto = signal(false);

  // ===== CONFIRM RESTAURAR OCULTOS =====
  mostrarConfirmRestaurar = signal(false);

  // ===== PULL TO REFRESH =====
  pullDistance = signal(0);
  pullOpacity = signal(0);
  isRefreshing = signal(false);

  private startY = 0;
  private isPulling = false;
  private readonly maxPull = 100;
  private readonly threshold = 60;

  get estaLogueado(): boolean {
    return this.authService.estaLogueado();
  }

  ngOnInit(): void {
    // 1. Verificar intereses (solo logueado)
    if (this.estaLogueado) {
      this.interesService.cargar().subscribe({
        next: (lista) => {
          this.tieneIntereses.set(lista.length > 0);
          this.verificandoIntereses.set(false);
        },
        error: () => {
          this.tieneIntereses.set(false);
          this.verificandoIntereses.set(false);
        }
      });
    } else {
      this.verificandoIntereses.set(false);
    }

    // 2. Cargar posts
    this.cargarPosts();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.timeouts.forEach(t => clearTimeout(t));
    this.timeouts.clear();
  }

  // ===== PULL TO REFRESH =====
  @HostListener('window:touchstart', ['$event'])
  onTouchStart(event: TouchEvent) {
    if (window.scrollY === 0 && !this.isRefreshing() && !this.cargando()) {
      this.startY = event.touches[0].clientY;
      this.isPulling = true;
    }
  }

  @HostListener('window:touchmove', ['$event'])
  onTouchMove(event: TouchEvent) {
    if (!this.isPulling || this.isRefreshing()) return;

    const currentY = event.touches[0].clientY;
    const diff = currentY - this.startY;

    if (diff > 0) {
      if (event.cancelable) {
        event.preventDefault();
      }
      const distance = Math.min(diff * 0.5, this.maxPull);
      this.pullDistance.set(distance);
      this.pullOpacity.set(Math.min(distance / this.threshold, 1));
    }
  }

  @HostListener('window:touchend')
  onTouchEnd() {
    if (!this.isPulling || this.isRefreshing()) return;
    this.isPulling = false;

    if (this.pullDistance() >= this.threshold) {
      this.triggerRefresh();
    } else {
      this.resetPull();
    }
  }

  private triggerRefresh() {
    this.isRefreshing.set(true);
    this.pullDistance.set(this.threshold);
    this.pullOpacity.set(1);

    const timeoutId = setTimeout(() => {
      this.timeouts.delete(timeoutId);
      this.cargarPostsInterno(() => this.finishRefresh());
    }, 1000);

    this.timeouts.add(timeoutId);
  }

  private finishRefresh() {
    this.isRefreshing.set(false);
    this.resetPull();
  }

  private resetPull() {
    this.pullDistance.set(0);
    this.pullOpacity.set(0);
  }

  // ===== MENÚ =====
  toggleMenu(): void {
    this.menuAbierto.update(v => !v);
  }

  cerrarMenu(): void {
    this.menuAbierto.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.menuAbierto()) return;
    const target = event.target as HTMLElement;
    if (!target.closest('.feed-menu')) {
      this.cerrarMenu();
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.menuAbierto()) this.cerrarMenu();
  }

  // ===== NAVEGACIÓN =====
  irALogin(): void {
    this.mostrarAvisoLogin.set(false);
    this.router.navigate(['/login'], { queryParams: { returnUrl: '/comunidad' } });
  }

  cerrarAvisoLogin(): void {
    this.mostrarAvisoLogin.set(false);
  }

  irACrearPublicacion(event?: Event): void {
    event?.preventDefault();
    if (!this.estaLogueado) {
      this.mensajeAvisoLogin.set('Debes registrarte para crear publicaciones.');
      this.mostrarAvisoLogin.set(true);
      return;
    }
    this.router.navigate(['/comunidad/nueva-publicacion']);
  }

  irAlPost(postId: number): void {
    if (Number.isFinite(postId) && Number.isInteger(postId) && postId > 0) {
      this.router.navigate(['/comunidad', postId]);
    }
  }

  irAMisIntereses(): void {
    this.router.navigate(['/mis-intereses']);
  }

  // ===== CARGA =====
  cargarPosts(): void {
    this.cargando.set(true);
    this.errorMsg.set(null);
    this.cargarPostsInterno();
  }

  private cargarPostsInterno(callbackFinal?: () => void): void {
    // Logueado → feed por intereses (PageResponse → content[])
    // Invitado  → feed normal (Post[])
    const peticion$: Observable<Post[]> = this.estaLogueado
      ? this.postService.feed(0, 50).pipe(
          map((page) => page.content ?? [])
        )
      : this.postService.listar();

    peticion$
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (lista: Post[]) => {
          this.posts.set(Array.isArray(lista) ? lista : []);
          this.cargando.set(false);
          callbackFinal?.();
        },
        error: (error: unknown) => {
          if (isDevMode()) console.error('FeedComponent: Error al cargar posts:', error);
          this.cargando.set(false);
          this.errorMsg.set('Error al cargar las publicaciones');
          this.posts.set([]);
          callbackFinal?.();
        }
      });
  }

  recargar(): void {
    this.cargarPosts();
  }

  // ===== RESTAURAR OCULTOS =====
  abrirConfirmRestaurar(): void {
    if (this.totalOcultos() === 0) return;
    this.mostrarConfirmRestaurar.set(true);
  }

  cerrarConfirmRestaurar(): void {
    this.mostrarConfirmRestaurar.set(false);
  }

  confirmarRestaurarTodos(): void {
    this.mostrarConfirmRestaurar.set(false);
    this.postsOcultos.mostrarTodos();
  }
}