// src/app/core/models/biblioteca.model.ts

// ============================================================
// TIPOS BASE
// ============================================================

export type CategoriaRecurso =
  | 'certificacion'
  | 'curso'
  | 'video'
  | 'articulo'
  | 'herramienta'
  | 'libro'
  | 'idiomas'
  | 'entretenimiento'
  | 'juego'
  | 'desarrollo'
  | 'recurso'
  | 'otro';

export type NivelRecurso = 'principiante' | 'intermedio' | 'avanzado';

// ============================================================
// RECURSO BIBLIOTECA
// ============================================================

export interface RecursoBiblioteca {
  id: number;
  titulo: string;
  descripcion: string;
  url: string;
  categoria: CategoriaRecurso | string;
  subcategoria?: string;
  imagen?: string;
  autor?: string;
  plataforma?: string;
  duracion?: string;
  nivel?: NivelRecurso | string | '';
  destacado?: boolean;

  // Auditoría
  fechaAgregado: Date | string;
  fechaActualizacion?: Date | string;

  // Tags
  tags?: string[];

  // Autor del recurso (para recursos subidos por usuarios)
  esUsuario?: boolean;
  usuarioId?: number;
  usuarioNombre?: string;

  // ===== REPOSITORIO GITHUB =====
  esRepositorio?: boolean;
  repoOwner?: string;
  repoName?: string;
  repoLenguaje?: string;
  repoEstrellas?: number;
  repoForks?: number;
  repoActualizado?: Date | string;
}

// ============================================================
// HISTORIAL
// ============================================================

export interface HistorialRecurso {
  id: number;
  recursoId?: number;
  accion: 'CREAR' | 'EDITAR' | 'ELIMINAR' | string;
  datosAnteriores?: string;
  datosNuevos?: string;
  ipUsuario?: string;
  usuarioNombre?: string;
  fechaAccion: string;
}