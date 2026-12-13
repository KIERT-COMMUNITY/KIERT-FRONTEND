import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { InteresService } from '../../core/services/interes.service';

@Component({
  selector: 'kiert-mis-intereses',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mis-intereses.component.html',
  styleUrl: './mis-intereses.component.scss'
})
export class MisInteresesComponent implements OnInit {
  private interesService = inject(InteresService);
  private router = inject(Router);

  cargando = signal(true);
  guardando = signal(false);
  error = signal<string | null>(null);
  exito = signal(false);

  chips = signal<string[]>([]);
  nuevoInteres = signal('');
  sugerencias = signal<string[]>([]);

  sugerenciasFiltradas = computed(() => {
    const q = this.nuevoInteres().trim().toLowerCase();
    const yaTiene = new Set(this.chips());
    return this.sugerencias()
      .filter(s => !yaTiene.has(s))
      .filter(s => !q || s.includes(q))
      .slice(0, 10);
  });

  ngOnInit(): void {
    this.interesService.cargar().subscribe({
      next: lista => {
        this.chips.set(lista.map(i => i.categoriaSlug));
        this.cargando.set(false);
      },
      error: () => {
        this.error.set('No se pudieron cargar tus intereses');
        this.cargando.set(false);
      }
    });

    this.interesService.categoriasPopulares(50).subscribe({
      next: lista => this.sugerencias.set(lista.map(c => c.categoria))
    });
  }

  agregar(raw?: string): void {
    const valor = (raw ?? this.nuevoInteres()).trim();
    if (!valor) return;

    const slug = this.normalizar(valor);
    if (!slug || slug.length < 2) {
      this.error.set('Categoría inválida (mínimo 2 caracteres)');
      return;
    }
    if (this.chips().includes(slug)) {
      this.error.set('Ya tienes esa categoría');
      return;
    }
    if (this.chips().length >= 50) {
      this.error.set('Máximo 50 intereses');
      return;
    }

    this.chips.update(c => [...c, slug]);
    this.nuevoInteres.set('');
    this.error.set(null);
  }

  quitar(slug: string): void {
    this.chips.update(c => c.filter(x => x !== slug));
  }

  guardar(): void {
    this.guardando.set(true);
    this.error.set(null);
    this.exito.set(false);

    this.interesService.reemplazar(this.chips()).subscribe({
      next: () => {
        this.guardando.set(false);
        this.exito.set(true);
        setTimeout(() => this.exito.set(false), 2500);
      },
      error: (err) => {
        this.guardando.set(false);
        this.error.set(err?.error?.message || 'Error al guardar');
      }
    });
  }

  volverAlFeed(): void {
    this.router.navigate(['/comunidad']);
  }

  private normalizar(raw: string): string {
    return raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-')
      .slice(0, 50);
  }
}