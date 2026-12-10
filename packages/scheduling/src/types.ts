/**
 * Contratos de datos del motor de planificación (fase 0).
 * Todas las entidades llevan `tenantId` (aislamiento entre empresas, REQ-002).
 * Trabajo y capacidad en minutos enteros.
 */

import type { Calendar, TimeInterval } from "./calendar.ts";
import type { LocalDate, LocalDateTime, Minutes } from "./dates.ts";

export type { Calendar, CalendarException, TimeInterval } from "./calendar.ts";
export type { LocalDate, LocalDateTime, Minutes, Weekday } from "./dates.ts";

/** Recurso planificable. No requiere cuenta de usuario (REQ-004). */
export interface Resource {
  id: string;
  tenantId: string;
  name: string;
  /** Interno (equipo) o externo (cliente, proveedor). Distingue HH internas/externas (REQ-045). */
  kind: "internal" | "external";
  /** Perfil para sugerir sustitutos: 'analista_programador', 'qa', ... */
  profile?: string;
  calendarId: string;
  /** Trabaja por su propio horario aunque quede fuera de la ventana del proyecto (turnos, fines de semana). */
  ownHours?: boolean;
  /** Tarifa por hora (entero en moneda de la empresa). Metadato para costos; el motor no lo usa. */
  hourlyRate?: number;
}

/** Ausencia: reduce o elimina disponibilidad. Sin motivo (REQ-007). */
export interface Absence {
  id: string;
  tenantId: string;
  resourceId: string;
  from: LocalDate;
  to: LocalDate;
  /** Omitido = día completo. Presente = intervalos no disponibles dentro del día. */
  intervals?: TimeInterval[];
  /** Motivo (vacaciones, licencia...). Metadato; el motor no lo usa. */
  reason?: string;
}

/** Modalidad de dedicación. Exactamente una; la otra cifra se calcula, nunca se multiplica (ADR-002). */
export type AssignmentMode =
  | { kind: "percent"; percent: number }
  | { kind: "hours_per_day"; minutesPerDay: Minutes };

export interface Project {
  id: string;
  tenantId: string;
  name: string;
  timeZone: string;
  /** Inicio del proyecto; las tareas sin predecesoras comienzan aquí (o después). */
  startAt: LocalDateTime;
  /** Ventana laborable del proyecto (opcional). Se interseca con el calendario del recurso. */
  calendarId?: string;
}

/** Reserva de capacidad de un recurso para un proyecto en un período (p. ej. 50/50). */
export interface AllocationPeriod {
  id: string;
  tenantId: string;
  projectId: string;
  resourceId: string;
  from: LocalDate;
  to: LocalDate;
  mode: AssignmentMode;
}

export type TaskKind = "task" | "summary" | "milestone";

export interface Task {
  id: string;
  tenantId: string;
  projectId: string;
  parentId?: string;
  kind: TaskKind;
  name: string;
  /** HH estimadas en minutos. Ignorado en resumen (se acumula) e hito (0). */
  workMinutes: Minutes;
  /** Fase 0: solo trabajo fijo. Otras modalidades importadas se convierten con advertencia. */
  scheduleMode?: "fixed_work";
  /** Orden visible entre hermanos. */
  order: number;
  /** Avance declarado 0–100. Metadato; el motor no lo usa. */
  percentComplete?: number;
  /**
   * Restricción «comenzar no antes del» (Project: ConstraintType 4, SNET), fecha-hora local del proyecto.
   * Es un límite inferior: si una predecesora termina después, manda la dependencia.
   */
  startNoEarlierThan?: LocalDateTime;
  /**
   * Inicio real (Project: ActualStart): la actividad ya comenzó en esa fecha-hora. Lo ocurrido no se replanifica: comienza
   * exactamente ahí y ni sus predecesoras ni «comenzar no antes del» la mueven (sus sucesoras sí dependen de ella).
   */
  actualStart?: LocalDateTime;
  /**
   * Fin real (Project: ActualFinish): la actividad terminó en esa fecha-hora. Junto con el inicio real, queda exactamente
   * en ese período y sus HH se reparten en él (según el calendario del proyecto); si exceden la capacidad del recurso,
   * se informa como conflicto (lo ocurrido no se replanifica).
   */
  actualFinish?: LocalDateTime;
  /** La actividad conlleva un entregable (pestaña Entregables). Metadato combinable con `cost`; el motor no lo usa. */
  deliverable?: boolean;
  /** La actividad conlleva un gasto del centro de costos. Metadato combinable con `deliverable`; el motor no lo usa. */
  cost?: boolean;
}

/** Marcas combinables de una actividad, además de su tipo (tarea o hito). */
export type TaskFlag = "deliverable" | "cost";

export type DependencyType = "FS" | "SS" | "FF" | "SF";

export interface Dependency {
  id: string;
  tenantId: string;
  predecessorId: string;
  successorId: string;
  /** Fase 0 solo FS. Otros tipos bloquean el recálculo de la sucesora con advertencia. */
  type: DependencyType;
  /** Desfase en minutos laborables del calendario de la sucesora (negativo = solape, en minutos corridos). */
  lagMinutes: Minutes;
}

export interface Assignment {
  id: string;
  tenantId: string;
  taskId: string;
  resourceId: string;
  workMinutes: Minutes;
  mode: AssignmentMode;
}

export type IntradayPolicy = "uniform_from_start";

export interface ScheduleOptions {
  /** Cómo se reparte el trabajo diario dentro de la jornada. Fixture de prueba: uniforme desde el inicio. */
  intradayPolicy?: IntradayPolicy;
  /** Días consecutivos sin capacidad antes de declarar 'no_availability'. */
  maxLookaheadDays?: number;
}

export interface ScheduleInput {
  tenantId: string;
  calendars: Calendar[];
  resources: Resource[];
  absences: Absence[];
  projects: Project[];
  allocations: AllocationPeriod[];
  tasks: Task[];
  dependencies: Dependency[];
  assignments: Assignment[];
  options?: ScheduleOptions;
}

// ---------------------------------------------------------------------------
// Resultado

export interface DayWork {
  date: LocalDate;
  /** Minutos de trabajo distribuidos ese día. */
  minutes: Minutes;
  /** Capacidad de la asignación ese día (tras calendario, ausencias y dedicación). */
  capacityMinutes: Minutes;
}

export interface AssignmentSchedule {
  assignmentId: string;
  taskId: string;
  resourceId: string;
  projectId: string;
  scheduled: boolean;
  start: LocalDateTime | null;
  finish: LocalDateTime | null;
  workMinutes: Minutes;
  distribution: DayWork[];
}

export interface TaskSchedule {
  taskId: string;
  projectId: string;
  kind: TaskKind;
  scheduled: boolean;
  start: LocalDateTime | null;
  finish: LocalDateTime | null;
  /** Instantes absolutos ISO 8601 (UTC) derivados con la zona del proyecto. */
  startUtc: string | null;
  finishUtc: string | null;
  /** HH totales en minutos (en resumen: suma de descendientes sin duplicar). */
  workMinutes: Minutes;
  workByResourceKind: { internal: Minutes; external: Minutes };
  /** Para tareas hoja: motivo del bloqueo si no se pudo programar. */
  blockedBy: string[];
}

export type Conflict =
  | {
      code: "reservation_overflow";
      resourceId: string;
      date: LocalDate;
      capacityMinutes: Minutes;
      reservedMinutes: Minutes;
      excessMinutes: Minutes;
      projectIds: string[];
    }
  | {
      code: "demand_overflow";
      scope: "project" | "resource";
      resourceId: string;
      projectId: string | null;
      date: LocalDate;
      capacityMinutes: Minutes;
      demandMinutes: Minutes;
      excessMinutes: Minutes;
      taskIds: string[];
    }
  | {
      code: "absence_impact";
      resourceId: string;
      projectId: string;
      taskId: string;
      assignmentId: string;
      date: LocalDate;
      lostMinutes: Minutes;
      /** Recursos del mismo perfil sin ausencia ese día. Solo sugerencia; nada se reasigna. */
      alternativeResourceIds: string[];
    }
  | {
      code: "no_availability";
      resourceId: string;
      projectId: string;
      taskId: string;
      assignmentId: string;
      fromDate: LocalDate;
      lookaheadDays: number;
    };

export interface EngineError {
  code:
    | "tenant_mismatch"
    | "dependency_cycle"
    | "missing_predecessor"
    | "missing_successor"
    | "missing_resource"
    | "missing_calendar"
    | "missing_project"
    | "missing_task"
    | "invalid_mode"
    | "invalid_calendar";
  message: string;
  entityIds: string[];
  path?: string[];
}

export interface EngineWarning {
  code:
    | "unsupported_dependency_type"
    /** Dependencia entre una tarea y su propio resumen (antecesor o descendiente): se ignora, como Project no la admite. */
    | "dependency_on_own_summary_ignored"
    | "summary_assignment_ignored"
    | "milestone_work_ignored"
    | "task_with_children_treated_as_summary"
    | "no_assignment"
    | "negative_lag_elapsed"
    | "lag_without_calendar_elapsed";
  message: string;
  entityIds: string[];
}

export interface ScheduleResult {
  ok: boolean;
  errors: EngineError[];
  warnings: EngineWarning[];
  tasks: Record<string, TaskSchedule>;
  assignments: Record<string, AssignmentSchedule>;
  conflicts: Conflict[];
}
