/** Spanish for the site's own words (lib/i18n.ts t("…")) in this part of the app. Keys are the English exactly as passed to t(). */
const words: Record<string, string> = {
  // badge.tsx
  "Active": "Activo",
  "Discharged": "Dado de alta",
  "On roster": "En la lista",
  "Removed": "Retirado",
  "Needs check-in": "Requiere verificación",
  "1 unread notification, 1 urgent": "1 notificación sin leer, 1 urgente",
  "1 unread notification": "1 notificación sin leer",
  "{n} unread notifications": "{n} notificaciones sin leer",
  "{n} unread notifications, 1 urgent": "{n} notificaciones sin leer, 1 urgente",
  "{n} unread notifications, {urgent} urgent": "{n} notificaciones sin leer, {urgent} urgentes",

  // birth-date-input.tsx, date-field.tsx
  "Date of birth": "Fecha de nacimiento",
  "MM/DD/YYYY": "MM/DD/AAAA",
  "Choose {label} on a calendar": "Elegir {label} en un calendario",
  "Choose another year": "Elegir otro año",
  "Year of birth": "Año de nacimiento",
  "Previous month": "Mes anterior",
  "Choose another month or year": "Elegir otro mes o año",
  "Next month": "Mes siguiente",
  "Choose a date": "Elija una fecha",
  "Previous year": "Año anterior",
  "Next year": "Año siguiente",
  "Today": "Hoy",
  "Clear": "Borrar",
  "Choose a year": "Elija un año",
  "Choose a time": "Elija una hora",
  "Set an exact time": "Poner una hora exacta",
  "Hour": "Hora",
  "Minute": "Minuto",
  "That time isn't allowed here.": "Esa hora no está permitida aquí.",
  "Quick times": "Horas rápidas",
  "Set {time}": "Poner {time}",
  "No times to choose from.": "No hay horas para elegir.",
  "Times": "Horas",
  "{label}, day": "{label}, día",
  "{label}, time": "{label}, hora",
  "Time": "Hora",

  // dialog.tsx, sheet.tsx
  "Close": "Cerrar",

  // export-menu.tsx
  "Plain spreadsheet data": "Datos simples de hoja de cálculo",
  "Formatted table with filters": "Tabla con formato y filtros",
  "Print-ready, grouped by site": "Lista para imprimir, agrupada por sitio",
  "Print": "Imprimir",
  "Export": "Exportar",
  "Print or export": "Imprimir o exportar",

  // field-parts.ts, help-tip.tsx, input.tsx
  "Choose one": "Elija una opción",
  "What's this?": "¿Qué es esto?",
  "Clear search": "Borrar búsqueda",

  // misc.tsx
  "Loading…": "Cargando…",
  "Load more": "Cargar más",
  "Auto-filled by AI": "Llenado automáticamente por IA",

  // select.tsx, suggest-field.tsx, suggest-input.tsx
  "Nothing to choose from.": "No hay nada para elegir.",
  "Suggestions": "Sugerencias",
  "Start typing…": "Empiece a escribir…",
  "Not in the list: “{value}” is kept as typed.": "No está en la lista: “{value}” se guarda tal como lo escribió.",
  "Or keep “{value}” as typed.": "O conserve “{value}” tal como lo escribió.",

  // toast.tsx
  "Dismiss": "Descartar",

  // Code forms' own kit (frontend/app-runtime: pickers.tsx, ui.tsx, charts.tsx), shown in the form's language
  "Choose a day": "Elija un día",
  "In a week": "En una semana",
  "Now": "Ahora",
  "Type a time": "Escriba una hora",
  "Type a time, e.g. 9:30am": "Escriba una hora, p. ej. 9:30am",
  "Use {time}": "Usar {time}",
  "Try 9:30am or 14:00": "Pruebe 9:30am o 14:00",
  "1 hr": "1 h",
  "{h} hrs": "{h} h",
  "{h} hr {m} min": "{h} h {m} min",
  "{m} min": "{m} min",
  "1 file": "1 archivo",
  "{n} files": "{n} archivos",
  "No changes since it was made.": "Sin cambios desde que se creó.",
  "{name} edited · {when}": "{name} lo editó · {when}",
  "{name} voided · {when}": "{name} lo anuló · {when}",
  "{name} restored · {when}": "{name} lo restauró · {when}",
  "Reason: {reason}": "Motivo: {reason}",
  "Photo": "Foto",
  "Loading photo": "Cargando foto",
  "Loading preview": "Cargando vista previa",
  "Add photo": "Agregar foto",
  "Remove photo": "Quitar foto",
  "Attach a file": "Adjuntar un archivo",
  "Total": "Total",
  "Nothing to show.": "Nada que mostrar.",
};
export default words;
