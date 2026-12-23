/** Spanish for the site's own words (lib/i18n.ts t("…")) in this part of the app. Keys are the English exactly as passed to t(). */
/*
 * lib: the Help page and its articles (lib/help/content.ts, screens/Help.tsx, components/PageHelp.tsx),
 * the welcome tour and the tour card (lib/tour, components/tour), and shared messages in frontend/src/lib.
 * Admin screens stay English, so where help text walks through one (Admin → External forms → New external
 * form…), the screen and button names are left in English to match what's on screen.
 */
const words: Record<string, string> = {
  // ── Help: areas ──────────────────────────────────────────────────────────
  "Getting started": "Primeros pasos",
  "Forms and entries": "Formularios y respuestas",
  "Roster and attendance": "Lista de residentes y asistencia",
  "Calendar": "Calendario",
  "Admin": "Administración",

  // ── Help: buttons to screens ─────────────────────────────────────────────
  "Home": "Inicio",
  "Profile & settings": "Perfil y configuración",
  "Notifications": "Notificaciones",
  "Choose what you're told": "Elegir qué le avisan",
  "Forms": "Formularios",
  "External forms (Admin)": "Formularios externos (Admin)",
  "Residents": "Residentes",
  "Review": "Revisión",
  "Reports": "Informes",
  "Attendance": "Asistencia",
  "Form builder": "Creador de formularios",
  "Forms catalog": "Catálogo de Formularios",
  "AI form builder": "Creador de formularios con IA",
  "Code forms": "Formularios de código",
  "Types": "Tipos",
  "Templates": "Plantillas",
  "Sent emails": "Correos enviados",
  "People & roles": "Personas y roles",
  "Groups": "Grupos",
  "Sites": "Sitios",
  "Roster rules": "Reglas de la lista",
  "Sign-in access": "Acceso para iniciar sesión",
  "API keys": "Claves de API",
  "Webhooks": "Webhooks",
  "Roster": "Lista de residentes",
  "Site settings": "Configuración del sitio",

  // ── Help: Getting around ─────────────────────────────────────────────────
  "Getting around Lantern Forms": "Cómo moverse en Lantern Forms",
  "Home, the menu, search, notifications and your profile.": "Inicio, el menú, la búsqueda, las notificaciones y su perfil.",
  "start begin menu sidebar dock navigation search tour home": "inicio empezar comenzar menú barra lateral dock navegación buscar búsqueda recorrido",
  "Where things are": "Dónde están las cosas",
  "On a computer, everything is in the menu on the left. On a phone or iPad it's the bar at the bottom: More holds the rest.":
    "En una computadora, todo está en el menú de la izquierda. En un teléfono o iPad es la barra de abajo: Más tiene el resto.",
  "Home shows what needs you today. Forms lists every form you can fill in.":
    "Inicio muestra lo que necesita su atención hoy. Formularios muestra todos los formularios que puede llenar.",
  "Search (top of the menu, or Ctrl K) finds screens and forms, and residents if you can see the roster.":
    "Buscar (arriba en el menú, o Ctrl K) encuentra pantallas y formularios, y residentes si puede ver la lista de residentes.",
  "The bell is your notifications. Your name, at the bottom, is your profile and settings.":
    "La campana son sus notificaciones. Su nombre, abajo, es su perfil y configuración.",
  "What you see depends on you": "Lo que ve depende de usted",
  "You only see the sites you've been approved for, and the forms that are open to you. Admins see everything.":
    "Solo ve los sitios para los que tiene aprobación y los formularios abiertos para usted. Los Admins ven todo.",
  "If something you need is missing, ask your Site Manager or an Admin to give you access.":
    "Si le falta algo que necesita, pídale acceso a su Site Manager o a un Admin.",
  "The tour": "El recorrido",
  "“Show me” below walks you around the screen you're on. You can run it again any time from Profile → Take the tour.":
    "“Muéstreme el sitio”, aquí abajo, le muestra la pantalla en la que está. Puede repetirlo cuando quiera desde Perfil → Hacer el recorrido.",

  // ── Help: Your notifications ─────────────────────────────────────────────
  "Your notifications": "Sus notificaciones",
  "What the bell tells you, urgent ones, and choosing what's emailed to you.": "Lo que le avisa la campana, las urgentes y cómo elegir qué le llega por correo.",
  "bell alerts email urgent daily summary digest required as it arrives": "campana alertas avisos correo email urgente resumen diario obligatoria al llegar",
  "The bell": "La campana",
  "Forms tell you about entries you need to know about, follow-ups waiting on you, and changes to your access.":
    "Los formularios le avisan de las respuestas que debe conocer, los seguimientos que esperan por usted y los cambios en su acceso.",
  "Opening one marks it read and takes you to what it's about.": "Al abrirla, queda marcada como leída y va directo al tema.",
  "Urgent ones are red and stay at the top until you've read them. They're emailed straight away.":
    "Las urgentes son rojas y se quedan arriba hasta que las lea. Se envían por correo de inmediato.",
  "Choosing what reaches you": "Elegir qué le llega",
  "Profile → Notifications lists everything that could be sent to you: the site's own, and each form's, one by one.":
    "Perfil → Notificaciones muestra todo lo que se le podría enviar: las del sitio y las de cada formulario, una por una.",
  "For each: in the app or not, and email as it arrives, in your daily summary, or not at all. Pick the hour your summary comes.":
    "Para cada una: en la aplicación o no, y por correo al llegar, en su resumen diario o nunca. Elija la hora en que llega su resumen.",
  "Some are Required (always in the app; you choose the email) or set by an Admin for everyone. You can turn a whole form off.":
    "Algunas son Obligatorias (siempre en la aplicación; usted elige el correo) o las fija un Admin para todos. Puede desactivar un formulario completo.",
  "“Send me a test” checks it reaches you.": "“Enviarme una prueba” comprueba que le llega.",
  "What's in an email": "Qué trae un correo",
  "Emails say what happened and what to do. Answers only go to Lantern addresses, and resident details never go in an email: sign in to see them.":
    "Los correos dicen qué pasó y qué hacer. Las respuestas solo van a direcciones de Lantern, y los datos de los residentes nunca van en un correo: inicie sesión para verlos.",

  // ── Help: Filling in a form ──────────────────────────────────────────────
  "Filling in a form": "Llenar un formulario",
  "Finding a form, filling it in, offline, and handing a device to a resident.": "Encontrar un formulario, llenarlo, sin conexión, y pasarle un dispositivo a un residente.",
  "fill submit form catalog pin offline draft lock hide nav bar dock resident tutorial show me how":
    "llenar enviar formulario catálogo fijar sin conexión borrador bloquear ocultar barra navegación dock residente tutorial muéstreme cómo",
  "Finding it": "Encontrarlo",
  "Forms lists every form open to you, by category. Search finds one by name.":
    "Formularios muestra todos los formularios abiertos para usted, por categoría. Buscar encuentra uno por su nombre.",
  "Pin the ones you use most: they show in the menu.": "Fije los que más usa: aparecen en el menú.",
  "Filling it in": "Llenarlo",
  "Required questions have a *. If something's missing, the form tells you before it sends.":
    "Las preguntas obligatorias tienen un *. Si falta algo, el formulario le avisa antes de enviarse.",
  "Your answers are kept on the device as you go, so a reload or a dropped connection doesn't lose them.":
    "Sus respuestas se guardan en el dispositivo mientras avanza, así que no se pierden si la página se recarga o se cae la conexión.",
  "No connection? Submit anyway: it's saved on the device and sends itself when you're back online.":
    "¿Sin conexión? Envíelo de todos modos: se guarda en el dispositivo y se envía solo cuando vuelva la conexión.",
  "Some forms have “Show me how”, a walk through the form.": "Algunos formularios tienen “Muéstreme cómo”, un recorrido por el formulario.",
  "Handing a device to a resident": "Pasarle un dispositivo a un residente",
  "Use “Hide nav bar” on the form first (“Hide dock” on a phone or iPad): only the form stays open, none of your screens.":
    "Primero use “Ocultar menú” en el formulario (“Ocultar barra” en un teléfono o iPad): solo queda abierto el formulario, ninguna de sus pantallas.",

  // ── Help: Entries ────────────────────────────────────────────────────────
  "Entries": "Respuestas",
  "Finding what was filed, who sees what, and exporting.": "Encontrar lo que se envió, quién ve qué y cómo exportar.",
  "entries submissions responses export spreadsheet void star": "respuestas envíos exportar hoja de cálculo anular estrella",
  "Where they are": "Dónde están",
  "On a form, “Your entries” (or “Entries”) lists what's been filed. Each one opens on its own page.":
    "En un formulario, “Sus respuestas” (o “Respuestas”) muestra lo que se ha enviado. Cada una se abre en su propia página.",
  "Search, filter by date, star the ones to come back to, and export to a spreadsheet.":
    "Busque, filtre por fecha, marque con estrella las que quiera revisar después y exporte a una hoja de cálculo.",
  "Who sees which entries": "Quién ve qué respuestas",
  "By default you see your own entries, the ones you're told about, and any that came through your share link.":
    "De forma predeterminada ve sus propias respuestas, aquellas de las que se le avisa y las que llegaron por su enlace para compartir.",
  "Some forms let you see every entry at your sites, or every entry. The form says which (“Your entries” or “Entries”).":
    "Algunos formularios le dejan ver todas las respuestas de sus sitios, o todas las respuestas. El formulario dice cuál (“Sus respuestas” o “Respuestas”).",
  "Admins, and the IT group, see every entry.": "Los Admins y el grupo de IT ven todas las respuestas.",
  "Mistakes": "Errores",
  "An entry filed by mistake can be voided by an Admin, with a reason. It's kept, marked void, so nothing is lost.":
    "Un Admin puede anular una respuesta enviada por error, indicando el motivo. Se conserva, marcada como anulada, así que no se pierde nada.",

  // ── Help: Follow-ups ─────────────────────────────────────────────────────
  "Follow-ups": "Seguimientos",
  "Entries that stay open until someone marks them done.": "Respuestas que quedan abiertas hasta que alguien las marca como hechas.",
  "follow up done open reminder task request hr it": "seguimiento hecho abierto recordatorio tarea solicitud hr it",
  "How they work": "Cómo funcionan",
  "On some forms (HR requests, say), each entry stays open until the people it's for mark it done, saying what they did.":
    "En algunos formularios (las solicitudes de HR, por ejemplo), cada respuesta queda abierta hasta que las personas a quienes va dirigida la marcan como hecha, diciendo qué hicieron.",
  "If it's for you, you're told, and reminded until it's done. Open the entry and use “Mark as done”.":
    "Si es para usted, se le avisa y se le recuerda hasta que esté hecha. Abra la respuesta y use “Marcar como listo”.",
  "Whoever filed it is told when it's done, with your note.": "Quien la envió recibe un aviso cuando está hecha, con su nota.",
  "Finding them": "Encontrarlos",
  "On a form's entries, filter by Open to see what's still waiting. Open ones have an amber badge.":
    "En las respuestas de un formulario, filtre por Abiertas para ver lo que sigue pendiente. Las abiertas tienen una etiqueta ámbar.",

  // ── Help: External forms ─────────────────────────────────────────────────
  "External forms: sharing by link or QR code": "Formularios externos: compartir por enlace o código QR",
  "Forms people outside Lantern fill in, your own link and QR code, and making one.":
    "Formularios que llenan personas fuera de Lantern, su propio enlace y código QR, y cómo crear uno.",
  "share link qr code external outside public art submissions refresh expire admin turn off make create new":
    "compartir enlace código qr externo fuera público arte envíos renovar vencer admin desactivar crear nuevo",
  "Your link": "Su enlace",
  "Some forms (like art submissions) are filled in by people outside Lantern. They're listed at the top of Forms under “Share with people outside Lantern”, and each one's page has “Share it”: both give you your own link and QR code.":
    "Algunos formularios (como los envíos de arte) los llenan personas fuera de Lantern. Aparecen arriba en Formularios, en “Compartir con personas fuera de Lantern”, y la página de cada uno tiene “Compartirlo”: ambos le dan su propio enlace y código QR.",
  "Send the link, or show the QR code on your phone or print it. Anyone with it can fill the form in without an account.":
    "Envíe el enlace, o muestre el código QR en su teléfono o imprímalo. Cualquier persona que lo tenga puede llenar el formulario sin una cuenta.",
  "What they send comes to Lantern, and you can see every entry that came through your link.":
    "Lo que envían llega a Lantern, y usted puede ver todas las respuestas que llegaron por su enlace.",
  "Keeping it safe": "Mantenerlo seguro",
  "Your link ends after the time you picked (90 days unless you choose otherwise).": "Su enlace vence después del tiempo que eligió (90 días, a menos que elija otro).",
  "Shared it somewhere you shouldn't have? Refresh it: you get a new link and QR code, and the old ones stop working straight away.":
    "¿Lo compartió donde no debía? Renuévelo: recibe un enlace y un código QR nuevos, y los anteriores dejan de funcionar de inmediato.",
  "If you leave Lantern or lose access to the form, your link stops working.": "Si deja Lantern o pierde el acceso al formulario, su enlace deja de funcionar.",
  "Making one (Admins)": "Crear uno (Admins)",
  "Admin → External forms → New external form, or Form builder → New form → People outside Lantern. It starts set to Anyone with a share link, with templates that fit (Site and Resident questions don't work on these).":
    "Admin → External forms → New external form, o Form builder → New form → People outside Lantern. Empieza configurado como Anyone with a share link, con plantillas adecuadas (las preguntas de sitio y de residente no funcionan en estos).",
  "A form you already have: its Settings → Who can fill it in → Anyone with a share link.":
    "Para un formulario que ya tiene: su Settings → Who can fill it in → Anyone with a share link.",
  "Publish it. The builder then has “Link & QR code”, and every employee who can open it gets their own.":
    "Publíquelo. Luego el creador de formularios tiene “Link & QR code”, y cada empleado que pueda abrirlo recibe el suyo.",
  "Looking after them (Admins)": "Administrarlos (Admins)",
  "Admin → External forms lists every one: your link and QR code, its entries, who's told, its sharing settings and everyone's links (turn any off).":
    "Admin → External forms muestra todos: su enlace y código QR, sus respuestas, a quién se avisa, su configuración para compartir y los enlaces de todos (puede desactivar cualquiera).",
  "To tell the employee when someone uses their link, add “Whoever shared the link” to the form's Who's told.":
    "Para avisarle al empleado cuando alguien usa su enlace, agregue “Whoever shared the link” en Who's told del formulario.",

  // ── Help: Roster ─────────────────────────────────────────────────────────
  "The roster": "La lista de residentes",
  "Residents at your sites, the review queue, attendance and reports.": "Los residentes de sus sitios, la cola de revisión, la asistencia y los informes.",
  "residents tenants roster review queue activity overview reports acuity": "residentes inquilinos lista revisión cola actividad resumen informes acuidad",
  "What it is": "Qué es",
  "The residents at the sites you're approved for. Search by name or unit, and open someone to see their details and history.":
    "Los residentes de los sitios para los que tiene aprobación. Busque por nombre o unidad, y abra a alguien para ver sus datos e historial.",
  "Reports shows the numbers across your sites (Overview) and every change to the roster (Activity).":
    "Informes muestra las cifras de sus sitios (Resumen) y cada cambio en la lista de residentes (Actividad).",
  "Review lists residents nobody has recorded anything for in a while, so the roster stays right.":
    "Revisión muestra a los residentes de quienes nadie ha registrado nada en un tiempo, para que la lista de residentes esté al día.",
  "If you manage the roster, mark each one still here (Keep) or no longer here (Remove). A removed resident can be restored.":
    "Si administra la lista de residentes, marque a cada uno como que sigue aquí (Mantener) o ya no está (Quitar). Un residente quitado se puede restaurar.",
  "Managing it": "Administrarla",
  "Site Managers manage the roster: adding and changing residents, Review, attendance and restoring. A Site Manager or Admin can give anyone else that too.":
    "Los Site Managers administran la lista de residentes: agregar y cambiar residentes, Revisión, asistencia y restaurar. Un Site Manager o un Admin también puede darle eso a otra persona.",
  "Activity shows what's been recorded, newest first.": "Actividad muestra lo que se ha registrado, lo más reciente primero.",

  // ── Help: Attendance ─────────────────────────────────────────────────────
  "Taking attendance for a group or event.": "Tomar asistencia de un grupo o evento.",
  "attendance roll call group event sign in": "asistencia pasar lista grupo evento registro",
  "Taking it": "Tomarla",
  "Attendance lists the sessions taken at your sites. People who manage the roster take new ones: pick the residents who came, then save.":
    "Asistencia muestra las sesiones tomadas en sus sitios. Quienes administran la lista de residentes toman nuevas: elija a los residentes que vinieron y luego guarde.",

  // ── Help: Calendar ───────────────────────────────────────────────────────
  "The calendar": "El calendario",
  "Events for every site or for yours.": "Eventos de todos los sitios o de los suyos.",
  "calendar events schedule outlook": "calendario eventos horario agenda outlook",
  "What you see": "Lo que ve",
  "Events for every site, and for the sites you work at. Open one for its details.": "Eventos para todos los sitios y para los sitios donde trabaja. Abra uno para ver sus detalles.",
  "Adding events": "Agregar eventos",
  "Admins add events for any site. Anyone an Admin lets edit the calendar adds events for their own sites.":
    "Los Admins agregan eventos para cualquier sitio. Quien tenga permiso de un Admin para editar el calendario agrega eventos para sus propios sitios.",
  "Need something added? Ask an Admin.": "¿Necesita agregar algo? Pídaselo a un Admin.",
  "Events can go to your Outlook calendar: on the Calendar, “Add to my Outlook”.": "Los eventos pueden ir a su calendario de Outlook: en el Calendario, “Agregar a mi Outlook”.",

  // ── Help: Building forms (Admin) ─────────────────────────────────────────
  "Building forms": "Crear formularios",
  "The form builder, publishing, and the Forms catalog.": "El creador de formularios, la publicación y el catálogo de Formularios.",
  "builder build form publish draft version catalog category card ai": "creador crear formulario publicar borrador versión catálogo categoría tarjeta ia",
  "The form builder": "El creador de formularios",
  "Build: add questions, rules and pages. The preview beside it shows the form on a phone, iPad or computer.":
    "Build: agregue preguntas, reglas y páginas. La vista previa al lado muestra el formulario en un teléfono, iPad o computadora.",
  "Settings: who can fill it in, who sees its entries, limits and dates. Notifications: who's told (see Notifications).":
    "Settings: quién puede llenarlo, quién ve sus respuestas, límites y fechas. Notifications: a quién se avisa (vea Notificaciones y correo).",
  "Changes are a draft until you Publish. Versions keeps every published version, and you can go back to one.":
    "Los cambios son un borrador hasta que use Publish. Versions guarda cada versión publicada, y puede volver a una.",
  "Who can fill it in": "Quién puede llenarlo",
  "Anyone signed in, some roles, public (anyone with the address), or anyone with a share link (each employee has their own link and QR code).":
    "Cualquier persona con sesión iniciada, algunos roles, público (cualquiera con la dirección) o cualquiera con un enlace para compartir (cada empleado tiene su propio enlace y código QR).",
  "Public and share-link forms can't use Site or Resident questions.": "Los formularios públicos y por enlace no pueden usar preguntas de sitio ni de residente.",
  "The Forms catalog": "El catálogo de Formularios",
  "What staff see on the Forms screen: categories, and a card for each form. Edit on a form built here opens its editor; other cards have their own page.":
    "Lo que el personal ve en la pantalla Formularios: categorías y una tarjeta para cada formulario. Edit en un formulario creado aquí abre su editor; las demás tarjetas tienen su propia página.",
  "A category or form can be limited to some groups, positions or people.": "Una categoría o un formulario se puede limitar a algunos grupos, puestos o personas.",

  // ── Help: Code forms (Admin) ─────────────────────────────────────────────
  "Forms with their own screens, rules and dashboards.": "Formularios con sus propias pantallas, reglas y paneles.",
  "code forms apps developer react server dashboard": "formularios de código aplicaciones apps desarrollador react servidor panel",
  "What they are": "Qué son",
  "A code form is a small project: its own pages, server code and form.json, for what a basic form can't do (custom screens, offline work, dashboards).":
    "Un formulario de código es un pequeño proyecto: sus propias páginas, código de servidor y form.json, para lo que un formulario básico no puede hacer (pantallas a medida, trabajo sin conexión, paneles).",
  "The editor shows the pages beside a live preview. Publish when it's ready; everyone gets it on their next visit.":
    "El editor muestra las páginas junto a una vista previa en vivo. Publíquelo cuando esté listo; todos lo reciben en su próxima visita.",
  "Its Settings sets its card, who sees its entries, and links to its Notifications.": "Su Settings define su tarjeta, quién ve sus respuestas, y enlaza a sus Notifications.",

  // ── Help: Notifications and email (Admin) ────────────────────────────────
  "Notifications and email": "Notificaciones y correo",
  "Who each form tells, email templates, the site's own emails and every email sent.":
    "A quién avisa cada formulario, las plantillas de correo, los correos propios del sitio y cada correo enviado.",
  "routing routes notify email template system emails look sent follow-up weekly report types required locked optional daily summary":
    "rutas avisar notificar correo plantilla correos del sistema aspecto enviados seguimiento informe semanal tipos obligatoria bloqueada opcional resumen diario",
  "Who a form tells": "A quién avisa un formulario",
  "Each form's routes say who's told about what: named people, a role, a group, a position, whoever filed it, or whoever shared the link. Optionally only at some sites or when answers match.":
    "Las rutas de cada formulario dicen a quién se le avisa de qué: personas con nombre, un rol, un grupo, un puesto, quien la envió o quien compartió el enlace. Opcionalmente, solo en algunos sitios o cuando las respuestas coinciden.",
  "It's in Admin → Notifications → Forms, and on the form's own Notifications tab: the same thing.":
    "Está en Admin → Notifications → Forms, y en la pestaña Notifications del propio formulario: es lo mismo.",
  "A route can be urgent, and chooses which answers go in the email (Lantern addresses only).":
    "Una ruta puede ser urgente, y elige qué respuestas van en el correo (solo a direcciones de Lantern).",
  "What people can change": "Lo que cada persona puede cambiar",
  "Each route is a notification of its own on the Profile of everyone it could reach, under the name you give it.":
    "Cada ruta es una notificación propia en el Perfil de todas las personas a quienes podría llegar, con el nombre que usted le dé.",
  "Required: always in the app; each person chooses whether it's emailed as it arrives, in their daily summary, or not at all. Optional: they choose everything. Locked: nobody can change it.":
    "Required (obligatoria): siempre en la aplicación; cada persona elige si le llega por correo al momento, en su resumen diario o nunca. Optional (opcional): cada persona elige todo. Locked (bloqueada): nadie puede cambiarla.",
  "Set what people get before they choose (as their default, the daily summary, or no email) on the route. The site's own notifications are set in Admin → Notifications → Types, which also lists every form's.":
    "En la ruta, defina lo que recibe cada persona antes de que elija (su opción predeterminada, el resumen diario o ningún correo). Las notificaciones propias del sitio se definen en Admin → Notifications → Types, que también muestra las de cada formulario.",
  "A route or weekly report picks a template for its wording, or keeps its own. Changing a template changes every email that uses it.":
    "Una ruta o un informe semanal elige una plantilla para su texto, o mantiene el suyo. Cambiar una plantilla cambia todos los correos que la usan.",
  "Super Admins make and change templates, the site's own emails (System emails) and how emails look (Look). Admins pick from them.":
    "Los Super Admins crean y cambian las plantillas, los correos propios del sitio (System emails) y el aspecto de los correos (Look). Los Admins eligen entre ellas.",
  "Follow-up and weekly reports": "Seguimiento e informes semanales",
  "Follow-up keeps entries open until marked done, with reminders.": "Follow-up mantiene las respuestas abiertas, con recordatorios, hasta que se marcan como hechas.",
  "A weekly report emails the past week's entries on a day and time.": "Un informe semanal envía por correo las respuestas de la última semana, un día y a una hora fijos.",
  "Sent emails lists every email the site sent, and whether it went.": "Sent emails muestra cada correo que envió el sitio, y si salió.",

  // ── Help: People, roles and access (Admin) ───────────────────────────────
  "People, roles and access": "Personas, roles y acceso",
  "Approving people, roles, sites, groups and switches.": "Aprobar personas, roles, sitios, grupos e interruptores.",
  "people users roles approve request access sites groups positions switches admin super admin":
    "personas usuarios roles aprobar solicitar acceso sitios grupos puestos interruptores admin super admin",
  "Letting people in": "Dar acceso a personas",
  "Someone new signs in with their Lantern account and presses Request access. Admins are told, and the request shows in People & roles: approve it with their role and sites, or decline it.":
    "Una persona nueva inicia sesión con su cuenta de Lantern y presiona Solicitar acceso. Se avisa a los Admins, y la solicitud aparece en Personas y roles: apruébela con su rol y sus sitios, o recházela.",
  "Only Admins let new people in, choosing their role and sites. Site Managers look after the people at their own sites, and approve them for more of those sites (Site settings).":
    "Solo los Admins dan acceso a personas nuevas, eligiendo su rol y sus sitios. Los Site Managers se ocupan de las personas de sus propios sitios y las aprueban para más de esos sitios (Configuración del sitio).",
  "Roles": "Roles",
  "Site Staff: fills in and reads forms, looks up residents, at their sites. Site Manager: also manages the roster and the people at their sites.":
    "Site Staff: llena y lee formularios y busca residentes en sus sitios. Site Manager: además administra la lista de residentes y a las personas de sus sitios.",
  "Main Office Staff: like Site Staff, at the sites they're approved for.": "Main Office Staff: como Site Staff, en los sitios para los que tiene aprobación.",
  "Admin: everything, every site. Super Admin: an Admin who also makes Admins, reads person records and owns email templates.":
    "Admin: todo, en todos los sitios. Super Admin: un Admin que además nombra Admins, lee los registros de las personas y es dueño de las plantillas de correo.",
  "Switches add to a role for one person: “Can manage the roster” and “Can edit the calendar”.":
    "Los interruptores agregan algo a un rol para una persona: “Can manage the roster” y “Can edit the calendar”.",
  "Groups and positions": "Grupos y puestos",
  "Groups (HR, IT…) gather people by job title or by hand. Forms, categories and routes can be limited to groups or positions.":
    "Los grupos (HR, IT…) reúnen a personas por puesto o a mano. Los formularios, las categorías y las rutas se pueden limitar a grupos o puestos.",
  "Members of the IT group see every form and entry.": "Los miembros del grupo de IT ven todos los formularios y todas las respuestas.",

  // ── Help: A person's records (Super Admin) ───────────────────────────────
  "A person's records": "Los registros de una persona",
  "Everything one person filed, was told and did.": "Todo lo que una persona envió, lo que se le avisó y lo que hizo.",
  "records person history audit super admin": "registros persona historial auditoría super admin",
  "What's there": "Qué hay",
  "In People & roles, Records on a person: the entries they filed, follow-ups they did and ones waiting on them, their notifications and emails, what they changed, and which forms they can open.":
    "En Personas y roles, Records en una persona: las respuestas que envió, los seguimientos que hizo y los que esperan por ella, sus notificaciones y correos, lo que cambió y qué formularios puede abrir.",
  "Super Admins only. It changes nothing.": "Solo Super Admins. No cambia nada.",

  // ── Help: Sites and settings (Admin) ─────────────────────────────────────
  "Sites and settings": "Sitios y configuración",
  "Sites, roster rules, sign-in access and the tenant import.": "Sitios, reglas de la lista, acceso para iniciar sesión y la importación de inquilinos.",
  "sites settings roster rules review hours sign in domains import tenants": "sitios configuración reglas lista revisión horas iniciar sesión dominios importar inquilinos",
  "What's here": "Qué hay aquí",
  "Sites: add and change sites, and turn them off.": "Sites: agregue y cambie sitios, y desactívelos.",
  "Roster rules: how long before a resident shows in Review, for everyone or per site.":
    "Roster rules: cuánto tiempo pasa antes de que un residente aparezca en Revisión, para todos o por sitio.",
  "Sign-in access: which other email domains may sign in, and whether the welcome tour starts by itself.":
    "Sign-in access: qué otros dominios de correo pueden iniciar sesión, y si el recorrido de bienvenida empieza solo.",
  "Import tenant list: bring in a property-management export.": "Import tenant list: traiga una exportación del sistema de administración de propiedades.",

  // ── Help: Integrations (Admin) ───────────────────────────────────────────
  "Integrations and the AI assistant": "Integraciones y el asistente de IA",
  "API keys, Claude (MCP), webhooks and WordPress.": "Claves de API, Claude (MCP), webhooks y WordPress.",
  "api keys mcp claude ai webhook wordpress power automate integration": "claves api mcp claude ia webhook wordpress power automate integración",
  "API keys let another system, or Claude through the MCP, work with the site. A key only does what its scopes allow, and never more than the person who made it can.":
    "Las claves de API permiten que otro sistema, o Claude a través del MCP, trabaje con el sitio. Una clave solo hace lo que permiten sus alcances, y nunca más de lo que puede la persona que la creó.",
  "Treat a key like a password: never paste it in a chat or a file. Revoke one you think has been seen.":
    "Trate una clave como una contraseña: nunca la pegue en un chat ni en un archivo. Revoque la que crea que alguien vio.",
  "Webhooks send events to another system as they happen.": "Los webhooks envían eventos a otro sistema en el momento en que ocurren.",

  // ── Help: role guides ────────────────────────────────────────────────────
  "You fill in forms and look up residents at your sites.": "Usted llena formularios y busca residentes en sus sitios.",
  "Fill in the forms open to you, even offline.": "Llenar los formularios abiertos para usted, incluso sin conexión.",
  "See your own entries, and the ones you're told about.": "Ver sus propias respuestas y aquellas de las que se le avisa.",
  "Look up residents at your sites.": "Buscar residentes en sus sitios.",
  "Share forms meant for people outside Lantern, with your own link and QR code.": "Compartir formularios para personas fuera de Lantern, con su propio enlace y código QR.",
  "Mark follow-ups done when they're for you.": "Marcar como hechos los seguimientos que son para usted.",
  "Everything Site Staff do, plus managing the roster and the people at your sites.":
    "Todo lo que hace Site Staff, más administrar la lista de residentes y a las personas de sus sitios.",
  "Everything Site Staff can.": "Todo lo que puede Site Staff.",
  "Manage the roster: add and change residents, work through Review, take attendance, restore removed residents.":
    "Administrar la lista de residentes: agregar y cambiar residentes, trabajar en Revisión, tomar asistencia, restaurar residentes quitados.",
  "Look after the people at your sites, and approve them for more of your sites (Site settings). Only Admins let new people in.":
    "Ocuparse de las personas de sus sitios y aprobarlas para más de sus sitios (Configuración del sitio). Solo los Admins dan acceso a personas nuevas.",
  "You fill in and read forms, and look up residents, at the sites you're approved for.":
    "Usted llena y lee formularios, y busca residentes, en los sitios para los que tiene aprobación.",
  "Fill in the forms open to you.": "Llenar los formularios abiertos para usted.",
  "You look up residents and file and read incident reports at the sites you cover. No other forms, and no calendar.":
    "Usted busca residentes, y envía y lee informes de incidentes, en los sitios que cubre. Ningún otro formulario, y sin calendario.",
  "Look up residents at the sites you're assigned (the roster), without changing it.":
    "Buscar residentes en los sitios que tiene asignados (la lista de residentes), sin cambiarla.",
  "File incident reports at those sites.": "Enviar informes de incidentes en esos sitios.",
  "Read those incident reports, and their Reports.": "Leer esos informes de incidentes y su pestaña Reports.",
  "You run the site: forms, notifications, people, sites and settings, on every site.":
    "Usted administra el sitio: formularios, notificaciones, personas, sitios y configuración, en todos los sitios.",
  "Build forms and decide who can fill them in and who sees their entries.": "Crear formularios y decidir quién puede llenarlos y quién ve sus respuestas.",
  "Set who each form tells, follow-ups and weekly reports.": "Definir a quién avisa cada formulario, los seguimientos y los informes semanales.",
  "Let people in, give roles and sites, and manage groups.": "Dar acceso a personas, asignar roles y sitios, y administrar grupos.",
  "Manage sites, roster rules, sign-in access and integrations.": "Administrar sitios, reglas de la lista, acceso para iniciar sesión e integraciones.",
  "See every entry, and void one filed by mistake.": "Ver todas las respuestas y anular una enviada por error.",
  "An Admin who also makes Admins, reads a person's records, and owns the organization's email templates.":
    "Un Admin que además nombra Admins, lee los registros de una persona y es dueño de las plantillas de correo de la organización.",
  "Everything an Admin can.": "Todo lo que puede un Admin.",
  "Make someone an Admin, or change or remove one.": "Nombrar Admin a alguien, o cambiar o quitar uno.",
  "Read a person's records: what they filed, were told and did.": "Leer los registros de una persona: lo que envió, lo que se le avisó y lo que hizo.",
  "Make and change email templates, the site's own emails and how emails look.":
    "Crear y cambiar las plantillas de correo, los correos propios del sitio y el aspecto de los correos.",
  "Choose which groups see every form and entry (IT by default).": "Elegir qué grupos ven todos los formularios y respuestas (IT, de forma predeterminada).",

  // ── Help: I want to… ─────────────────────────────────────────────────────
  "Fill in a form": "Llenar un formulario",
  "Get my link and QR code to share a form outside Lantern": "Obtener mi enlace y código QR para compartir un formulario fuera de Lantern",
  "Choose what I'm emailed about": "Elegir qué me llega por correo",
  "Look up a resident": "Buscar a un residente",
  "Add or change a resident": "Agregar o cambiar un residente",
  "Take attendance": "Tomar asistencia",
  "Add a calendar event": "Agregar un evento al calendario",
  "Approve someone who asked for access": "Aprobar a alguien que pidió acceso",
  "Give someone a role or sites": "Darle a alguien un rol o sitios",
  "Make a form for people outside Lantern, with a QR code": "Crear un formulario para personas fuera de Lantern, con código QR",
  "Build a new form for staff": "Crear un formulario nuevo para el personal",
  "Choose who's told about a form's entries": "Elegir a quién se avisa de las respuestas de un formulario",
  "Put a form on the Forms screen": "Poner un formulario en la pantalla Formularios",
  "Turn off someone's share link": "Desactivar el enlace para compartir de alguien",
  "See the site as someone else sees it": "Ver el sitio como lo ve otra persona",
  "Add a site": "Agregar un sitio",
  "Make an API key (for Claude or another system)": "Crear una clave de API (para Claude u otro sistema)",

  // ── Help: what a role can see and change ─────────────────────────────────
  "Only the forms your role is for (the incident reports).": "Solo los formularios de su rol (los informes de incidentes).",
  "Every form open to you, by category.": "Todos los formularios abiertos para usted, por categoría.",
  "Fill them in, even offline; drafts are kept as you go.": "Llenarlos, incluso sin conexión; los borradores se guardan mientras avanza.",
  "Every entry, on every form.": "Todas las respuestas de todos los formularios.",
  "Your own entries, the ones you're told about, ones that came through your share link, and any more a form opens to you.":
    "Sus propias respuestas, aquellas de las que se le avisa, las que llegaron por su enlace para compartir y cualquier otra que un formulario le abra.",
  "Star entries and export them to a spreadsheet.": "Marcar respuestas con estrella y exportarlas a una hoja de cálculo.",
  "Mark a follow-up done when it's for you.": "Marcar como hecho un seguimiento que es para usted.",
  "Void an entry filed by mistake, with a reason (it's kept, marked void).": "Anular una respuesta enviada por error, indicando el motivo (se conserva, marcada como anulada).",
  "Share links and QR codes": "Enlaces para compartir y códigos QR",
  "Every form shared by link, and everyone's links.": "Todos los formularios que se comparten por enlace, y los enlaces de todos.",
  "Your own link and QR code on forms shared by link, and what came through it.":
    "Su propio enlace y código QR en los formularios que se comparten por enlace, y lo que llegó por él.",
  "Get your own link, choose when it ends, and refresh it to stop the old one.": "Obtener su propio enlace, elegir cuándo vence y renovarlo para desactivar el anterior.",
  "Turn anyone's link off, and change a form's share settings.": "Desactivar el enlace de cualquier persona y cambiar la configuración para compartir de un formulario.",
  "What forms tell you, follow-ups waiting on you, and changes to your access.": "Lo que le avisan los formularios, los seguimientos que esperan por usted y los cambios en su acceso.",
  "Choose what's emailed to you, and when (Profile → Notifications).": "Elegir qué le llega por correo, y cuándo (Perfil → Notificaciones).",
  "Events for every site and for yours.": "Eventos de todos los sitios y de los suyos.",
  "Add, change and remove any event, at any site, and the categories.": "Agregar, cambiar y quitar cualquier evento, en cualquier sitio, y las categorías.",
  "Add, change and remove events at your own sites (not every-site events or categories).":
    "Agregar, cambiar y quitar eventos en sus propios sitios (no los eventos de todos los sitios ni las categorías).",
  "Add events to your own Outlook. To add one to the calendar, ask an Admin.": "Agregar eventos a su propio Outlook. Para agregar uno al calendario, pídaselo a un Admin.",
  "Residents at every site, Review, Overview and attendance.": "Residentes de todos los sitios, Revisión, Resumen y asistencia.",
  "Residents at every site, Overview and attendance.": "Residentes de todos los sitios, Resumen y asistencia.",
  "Residents at your sites, Review, Overview and attendance.": "Residentes de sus sitios, Revisión, Resumen y asistencia.",
  "Residents at your sites, Overview and attendance.": "Residentes de sus sitios, Resumen y asistencia.",
  "Add and change residents, take attendance, Keep or Remove in Review, and restore removed residents.":
    "Agregar y cambiar residentes, tomar asistencia, Mantener o Quitar en Revisión, y restaurar residentes quitados.",
  "Nothing: looking up only. A Site Manager or Admin can turn on “Can manage the roster” for you.":
    "Nada: solo consultar. Un Site Manager o un Admin puede activarle “Can manage the roster”.",
  "Activity": "Actividad",
  "Everything that happened on the site, by anyone (the audit log).": "Todo lo que pasó en el sitio, hecho por cualquier persona (el registro de auditoría).",
  "What was recorded for residents at every site.": "Lo que se registró para los residentes de todos los sitios.",
  "What was recorded for residents at your sites.": "Lo que se registró para los residentes de sus sitios.",
  "Site settings (people)": "Configuración del sitio (personas)",
  "Everyone, their roles, sites and switches, and access requests.": "Todas las personas, sus roles, sitios e interruptores, y las solicitudes de acceso.",
  "The people at your sites, and requests for your sites.": "Las personas de sus sitios y las solicitudes para sus sitios.",
  "Let people in or decline them, give roles and sites, turn switches on and off, and remove people.":
    "Dar acceso a personas o rechazarlas, asignar roles y sitios, activar y desactivar interruptores, y quitar personas.",
  "Make someone an Admin, and change or remove an Admin.": "Nombrar Admin a alguien, y cambiar o quitar un Admin.",
  "Admins are a Super Admin's to make or change.": "Solo un Super Admin puede nombrar o cambiar Admins.",
  "Approve or decline requests and remove people at your sites, and give the site roles (Site Staff, Site Manager, Main Office Staff). Only Admins let new people in.":
    "Aprobar o rechazar solicitudes y quitar personas en sus sitios, y asignar los roles de sitio (Site Staff, Site Manager, Main Office Staff). Solo los Admins dan acceso a personas nuevas.",
  "Everything one person filed, was told and did, and which forms they can open.": "Todo lo que una persona envió, lo que se le avisó y lo que hizo, y qué formularios puede abrir.",
  "Nothing: it's for looking.": "Nada: es solo para consultar.",
  "Every group and who's in it.": "Todos los grupos y quién está en cada uno.",
  "Make groups, by job title or by hand, and change who's in them.": "Crear grupos, por puesto o a mano, y cambiar quién está en ellos.",
  "Form builder and Forms catalog": "Creador de formularios y catálogo de Formularios",
  "Every form, its drafts and versions, and the catalog staff see.": "Todos los formularios, sus borradores y versiones, y el catálogo que ve el personal.",
  "Build, change, publish and go back to a version of any form, with the builder or the AI form builder.":
    "Crear, cambiar, publicar y volver a una versión de cualquier formulario, con el creador de formularios o el creador con IA.",
  "Choose who fills each form in and who sees its entries.": "Elegir quién llena cada formulario y quién ve sus respuestas.",
  "Arrange the Forms catalog, and limit a category or form to groups, positions or people.":
    "Organizar el catálogo de Formularios y limitar una categoría o un formulario a grupos, puestos o personas.",
  "Every code form: its pages, server code and data.": "Todos los formularios de código: sus páginas, código de servidor y datos.",
  "Build, test and publish code forms.": "Crear, probar y publicar formularios de código.",
  "Who each form tells, the email templates, the site's own emails, and every email sent.":
    "A quién avisa cada formulario, las plantillas de correo, los correos propios del sitio y cada correo enviado.",
  "Set who each form tells and when, follow-ups and weekly reports.": "Definir a quién avisa cada formulario y cuándo, los seguimientos y los informes semanales.",
  "Pick from the email templates (a Super Admin makes and changes them).": "Elegir entre las plantillas de correo (un Super Admin las crea y las cambia).",
  "Form notifications": "Notificaciones de formularios",
  "Every site.": "Todos los sitios.",
  "Your sites' roster rules.": "Las reglas de la lista de sus sitios.",
  "Add, change and turn off sites, and import a tenant list.": "Agregar, cambiar y desactivar sitios, e importar una lista de inquilinos.",
  "Change how long before a resident at your sites shows in Review.": "Cambiar cuánto tiempo pasa antes de que un residente de sus sitios aparezca en Revisión.",
  "Settings and sign-in access": "Configuración y acceso para iniciar sesión",
  "The site's settings.": "La configuración del sitio.",
  "Roster rules for everyone or per site, which other email domains may sign in, and whether the welcome tour starts by itself.":
    "Las reglas de la lista para todos o por sitio, qué otros dominios de correo pueden iniciar sesión y si el recorrido de bienvenida empieza solo.",
  "Settings": "Configuración",
  "Integrations": "Integraciones",
  "API keys, webhooks and WordPress.": "Claves de API, webhooks y WordPress.",
  "Make and revoke API keys (for other systems and Claude), and set up webhooks and WordPress.":
    "Crear y revocar claves de API (para otros sistemas y Claude), y configurar webhooks y WordPress.",
  "Dev log": "Registro de desarrollo",
  "Response times, errors, memory and the server log.": "Tiempos de respuesta, errores, memoria y el registro del servidor.",
  "The dev log": "El registro de desarrollo",

  // ── Help page (screens/Help.tsx) and the "?" beside a page's title ──────
  "Show me around": "Muéstreme el sitio",
  "Help": "Ayuda",
  "What you can do in Lantern Forms, and where to go to do it.": "Lo que puede hacer en Lantern Forms, y adónde ir para hacerlo.",
  "Search the help": "Buscar en la ayuda",
  "Nothing matches": "No hay coincidencias",
  "Try fewer or other words.": "Pruebe con menos palabras o con otras.",
  "I want to…": "Quiero…",
  "Pick one to go straight there, or search for it above: try “QR code”.": "Elija una para ir directo, o búsquela arriba: pruebe “código QR”.",
  "What you can see and change": "Lo que puede ver y cambiar",
  "What this role can see and change": "Lo que este rol puede ver y cambiar",
  "Worked out from your role and anything turned on for you, so it's exactly what the site lets you do.":
    "Calculado a partir de su rol y de lo que se haya activado para usted, así que es exactamente lo que el sitio le permite hacer.",
  "Worked out from the role itself. An Admin can turn on more for one person.": "Calculado a partir del rol. Un Admin puede activar más para una persona.",
  "Turned on for you": "Activado para usted",
  "See:": "Ver:",
  "Change:": "Cambiar:",
  "Go there": "Ir allí",
  "Not with your role:": "No con su rol:",
  "Not with this role:": "No con este rol:",
  "Ask an Admin if you need one.": "Pídaselo a un Admin si lo necesita.",
  "Your role: {role}": "Su rol: {role}",
  "You can": "Puede",
  "Start here": "Empiece aquí",
  "Read first": "Lea primero",
  "What each role can do": "Lo que puede hacer cada rol",
  "{role} (you)": "{role} (usted)",
  "There's no guide for that role.": "No hay una guía para ese rol.",
  "Your role.": "Su rol.",
  "What this role can do. Ask an Admin if you need it.": "Lo que puede hacer este rol. Pídaselo a un Admin si lo necesita.",
  "There's no help page there.": "No hay una página de ayuda ahí.",
  "It may have moved: search the help.": "Puede que se haya movido: busque en la ayuda.",
  "This is for people who can use this part of the site, which your role can't. Ask an Admin if you need it.":
    "Esto es para quienes pueden usar esta parte del sitio, y su rol no puede. Pídaselo a un Admin si lo necesita.",
  "Go there:": "Ir allí:",
  "Also about {area}": "Más sobre {area}",
  "Help: {title}": "Ayuda: {title}",
  "Help: about this page": "Ayuda: sobre esta página",
  "Learn more: {title}": "Más información: {title}",
  "All help": "Toda la ayuda",

  // ── Form tutorials: the title when a tutorial has none of its own ────────
  "How to use {form}": "Cómo usar {form}",

  // ── Welcome tour: sample forms and residents (lib/tour/sampleData.ts) ────
  // "check" is what the tour asks people to type: a word of the sample form's title, and of no other sample's.
  "check": "registro",
  "Daily check-in": "Registro diario",
  "Sample": "Ejemplo",
  "Daily work": "Trabajo diario",
  "Who you saw today, and anything to follow up on.": "A quién vio hoy y lo que haya que seguir.",
  "Meal count": "Conteo de comidas",
  "How many meals went out at each serving.": "Cuántas comidas se sirvieron en cada turno.",
  "Requests": "Solicitudes",
  "Repair request": "Solicitud de reparación",
  "Something broken in a unit or a shared space.": "Algo roto en una unidad o en un espacio común.",
  "Supply order": "Pedido de suministros",
  "Cleaning, office and kitchen supplies.": "Suministros de limpieza, oficina y cocina.",
  "{n} residents to review": "{n} residentes por revisar",
  "{site} · not seen in 48+ hours": "{site} · sin actividad en más de 48 horas",
  "Finish your {form}": "Termine su {form}",
  "Saved on this device yesterday": "Guardado en este dispositivo ayer",
  "Continue": "Continuar",
  "You": "Usted",
  "You submitted": "Usted envió",
  "{name} submitted": "{name} envió",
  "{name} added": "{name} agregó",
  "to the roster": "a la lista de residentes",

  // ── Welcome tour (lib/tour/siteTour.ts) ──────────────────────────────────
  "Here's a quick look around, shown for what you can do as a member of staff.": "Este es un recorrido rápido, según lo que puede hacer como miembro del personal.",
  "Here's a quick look around, shown for what you can do as {role}.": "Este es un recorrido rápido, según lo que puede hacer como {role}.",
  "Here's a quick look around, shown for what you can do as an {role}.": "Este es un recorrido rápido, según lo que puede hacer como {role}.",
  "Here's a quick look around, shown for what you can do as a {role}.": "Este es un recorrido rápido, según lo que puede hacer como {role}.",
  "{list} and {last}": "{list} y {last}",
  "This is where Lantern's forms, the residents' roster and the calendar live.": "Aquí están los formularios de Lantern, la lista de residentes y el calendario.",
  "This is where Lantern's forms and the residents' roster live.": "Aquí están los formularios de Lantern y la lista de residentes.",
  "This is where Lantern's forms and the calendar live.": "Aquí están los formularios de Lantern y el calendario.",
  "This is where Lantern's forms live.": "Aquí están los formularios de Lantern.",
  "Home, the Roster, the Calendar and the forms you pin.": "Inicio, la Lista de residentes, el Calendario y los formularios que fije.",
  "Home, the Roster and the forms you pin.": "Inicio, la Lista de residentes y los formularios que fije.",
  "Home, the Calendar and the forms you pin.": "Inicio, el Calendario y los formularios que fije.",
  "Home and the forms you pin.": "Inicio y los formularios que fije.",
  "Home, Forms, the Roster, the Calendar and the forms you pin.": "Inicio, Formularios, la Lista de residentes, el Calendario y los formularios que fije.",
  "Home, Forms, the Roster and the forms you pin.": "Inicio, Formularios, la Lista de residentes y los formularios que fije.",
  "Home, Forms, the Calendar and the forms you pin.": "Inicio, Formularios, el Calendario y los formularios que fije.",
  "Home, Forms and the forms you pin.": "Inicio, Formularios y los formularios que fije.",
  "Welcome to Lantern Forms, {name}": "Le damos la bienvenida a Lantern Forms, {name}",
  "Welcome to Lantern Forms": "Le damos la bienvenida a Lantern Forms",
  "It takes about a minute. Skip it if you like: it's on your Profile whenever you want it.":
    "Toma más o menos un minuto. Puede saltarlo si quiere: está en su Perfil cuando lo necesite.",
  "Everything is in the sidebar": "Todo está en la barra lateral",
  "Press **Ctrl K** to search for a screen, a form or a resident.": "Presione **Ctrl K** para buscar una pantalla, un formulario o un residente.",
  "Press **Ctrl K** to search for a screen or a form.": "Presione **Ctrl K** para buscar una pantalla o un formulario.",
  "Everything is down here": "Todo está aquí abajo",
  "**All forms** opens every form, like the apps on a home screen.": "**Todos los formularios** abre todos los formularios, como las aplicaciones en la pantalla de inicio.",
  "This is Home": "Esto es Inicio",
  "What needs you, what's coming up on the calendar, what happened lately and your notifications.":
    "Lo que necesita su atención, lo que viene en el calendario, lo que pasó hace poco y sus notificaciones.",
  "What needs you, what happened lately and your notifications.": "Lo que necesita su atención, lo que pasó hace poco y sus notificaciones.",
  "**Customize** changes what's here, any time you like.": "**Personalizar** cambia lo que hay aquí, cuando quiera.",
  "Needs your attention": "Necesita su atención",
  "Residents due for a review, and anything a form flags for you, show up here. When it's empty, you're caught up.":
    "Aquí aparecen los residentes que toca revisar y todo lo que un formulario le señale. Cuando está vacío, está al día.",
  "Anything a form flags for you shows up here. When it's empty, you're caught up.": "Aquí aparece todo lo que un formulario le señale. Cuando está vacío, está al día.",
  "Open Forms": "Abra Formularios",
  "Every form lives on one page. Click **All forms**.": "Todos los formularios están en una sola página. Haga clic en **Todos los formularios**.",
  "Your forms": "Sus formularios",
  "Every form you can fill in, in groups. Tap a group to see its forms, or search at the top.":
    "Todos los formularios que puede llenar, en grupos. Toque un grupo para ver sus formularios, o busque arriba.",
  "Every form you can fill in. Pick a group on the left, or type in the filter box. A form that opens on another site is marked with an arrow.":
    "Todos los formularios que puede llenar. Elija un grupo a la izquierda, o escriba en el cuadro de filtro. Un formulario que se abre en otro sitio web lleva una flecha.",
  "For this tour these are **sample** forms. Try anything: nothing you do here is saved, and your real forms come back when the tour ends.":
    "Para este recorrido, estos son formularios de **ejemplo**. Pruebe lo que quiera: nada de lo que haga aquí se guarda, y sus formularios reales vuelven cuando termine el recorrido.",
  "Find a form": "Busque un formulario",
  "Type **{word}** to find the {form} form.": "Escriba **{word}** para encontrar el formulario {form}.",
  "Pin the ones you use": "Fije los que usa",
  "Tap the pin on **{form}**. A pinned form stays in the dock, on every device you sign in on.":
    "Toque el pin de **{form}**. Un formulario fijado se queda en el dock, en todos los dispositivos donde inicie sesión.",
  "Click the pin on **{form}**. A pinned form stays in the sidebar, on every device you sign in on.":
    "Haga clic en el pin de **{form}**. Un formulario fijado se queda en la barra lateral, en todos los dispositivos donde inicie sesión.",
  "Open the Calendar": "Abra el Calendario",
  "Tap **Calendar**.": "Toque **Calendario**.",
  "Click **Calendar**.": "Haga clic en **Calendario**.",
  "Events across Lantern, for every site or for chosen ones.": "Eventos de todo Lantern, para todos los sitios o para los que elija.",
  "Events for every site, and for yours.": "Eventos para todos los sitios, y para los suyos.",
  "Switch between Month, Day and List.": "Cambie entre Mes, Día y Lista.",
  "Switch between Month, Week, Day and List.": "Cambie entre Mes, Semana, Día y Lista.",
  "Switch between Month, Week, Day and List; ← and → move through the weeks.": "Cambie entre Mes, Semana, Día y Lista; ← y → pasan de una semana a otra.",
  "**Outlook** puts them in your own Outlook calendar.": "**Outlook** los pone en su propio calendario de Outlook.",
  "You can add events: **New event**, or tap a day.": "Puede agregar eventos: **Nuevo evento**, o toque un día.",
  "You can add events: **New event**, or click a day or drag across the hours.": "Puede agregar eventos: **Nuevo evento**, o haga clic en un día o arrastre sobre las horas.",
  "You can add events for your sites: **New event**, or tap a day.": "Puede agregar eventos para sus sitios: **Nuevo evento**, o toque un día.",
  "You can add events for your sites: **New event**, or click a day or drag across the hours.":
    "Puede agregar eventos para sus sitios: **Nuevo evento**, o haga clic en un día o arrastre sobre las horas.",
  "Open the Roster": "Abra la Lista de residentes",
  "Tap **Roster**.": "Toque **Lista de residentes**.",
  "Click **Roster**.": "Haga clic en **Lista de residentes**.",
  "Residents at your sites. You aren't assigned to a site yet, so it's empty for now: ask your Site Manager, and your residents will show up here.":
    "Residentes de sus sitios. Todavía no tiene un sitio asignado, así que por ahora está vacía: pregúntele a su Site Manager, y sus residentes aparecerán aquí.",
  "Residents at every site.": "Residentes de todos los sitios.",
  "Residents at your sites.": "Residentes de sus sitios.",
  "Add, update or remove residents under **Residents**.": "Agregue, actualice o quite residentes en **Residentes**.",
  "**Attendance** and **Reports** have their own tabs.": "**Asistencia** e **Informes** tienen sus propias pestañas.",
  "The residents you see during the tour are **sample** people at Sample House.": "Los residentes que ve durante el recorrido son personas de **ejemplo** en Sample House.",
  "Open Review": "Abra Revisión",
  "**Review** lists people nobody has seen in a while. Tap **Review**.": "**Revisión** muestra a las personas que nadie ha visto en un tiempo. Toque **Revisión**.",
  "**Review** lists people nobody has seen in a while. Click **Review**.": "**Revisión** muestra a las personas que nadie ha visto en un tiempo. Haga clic en **Revisión**.",
  "Keep someone who's still here": "Mantenga a alguien que sigue aquí",
  "Jordan Example (a sample resident) hasn't been on a form in a few days. They're still living here, so tap **Keep**.":
    "Jordan Example (residente de ejemplo) no ha aparecido en ningún formulario desde hace unos días. Sigue viviendo aquí, así que toque **Mantener**.",
  "Jordan Example (a sample resident) hasn't been on a form in a few days. They're still living here, so click **Keep**.":
    "Jordan Example (residente de ejemplo) no ha aparecido en ningún formulario desde hace unos días. Sigue viviendo aquí, así que haga clic en **Mantener**.",
  "You can also swipe the card: right to keep, left to remove, down to skip.":
    "También puede deslizar la tarjeta: a la derecha para mantener, a la izquierda para quitar, hacia abajo para saltar.",
  "The bell tells you when something needs you: a request to approve, an entry to look at. Choose on your Profile what also comes by email.":
    "La campana le avisa cuando algo necesita su atención: una solicitud por aprobar, una respuesta por revisar. En su Perfil, elija qué le llega también por correo.",
  "Your profile": "Su perfil",
  "Choose the page you land on, your default site, light or dark, and how notifications reach you.":
    "Elija la página con la que empieza, su sitio predeterminado, modo claro u oscuro, y cómo le llegan las notificaciones.",
  "Choose the page you land on, light or dark, and how notifications reach you.": "Elija la página con la que empieza, modo claro u oscuro, y cómo le llegan las notificaciones.",
  "**Take the tour** is there too.": "**Hacer el recorrido** también está ahí.",
  "Change what the people at your sites can do, and which of your sites they're on.": "Cambie lo que pueden hacer las personas de sus sitios, y en cuáles de sus sitios están.",
  "the form builder and the Forms catalog": "el creador de formularios y el catálogo de Formularios",
  "code forms": "los formularios de código",
  "people and roles": "las personas y los roles",
  "sites": "los sitios",
  "settings": "la configuración",
  "API keys and integrations": "las claves de API y las integraciones",
  "the dev log": "el registro de desarrollo",
  "Where you manage {areas}, and more.": "Donde administra {areas}, y más.",
  "Where you manage {areas}.": "Donde administra {areas}.",
  "Admin works on a computer only.": "La administración solo funciona en una computadora.",
  "You, notifications and settings": "Usted, notificaciones y configuración",
  "Tap your picture for notifications, your profile and settings, and to sign out.": "Toque su foto para ver las notificaciones, su perfil y configuración, y para cerrar sesión.",
  "Works without Wi-Fi": "Funciona sin Wi-Fi",
  "No signal? Keep going. Forms you fill in are kept on this device and upload by themselves when the connection is back.":
    "¿Sin señal? Siga adelante. Los formularios que llene se guardan en este dispositivo y se suben solos cuando vuelva la conexión.",
  "To refresh a screen, pull it down from the top.": "Para actualizar una pantalla, deslícela hacia abajo desde arriba.",
  "You're all set": "Todo listo",
  "Open a form from **Forms** to get started. The first time you open a form that has a tutorial, it shows you how that form works.":
    "Abra un formulario desde **Formularios** para empezar. La primera vez que abra un formulario que tiene tutorial, este le muestra cómo funciona.",
  "Take this tour again any time from your **Profile**.": "Repita este recorrido cuando quiera desde su **Perfil**.",
  "Welcome tour": "Recorrido de bienvenida",

  // ── The tour card (components/tour/TourOverlay.tsx) ──────────────────────
  "{n} of {total}": "{n} de {total}",
  "Loading the next step": "Cargando el siguiente paso",
  "Still loading…": "Sigue cargando…",
  "End the tour": "Terminar el recorrido",
  "End the tutorial": "Terminar el tutorial",
  "This part of the page didn't show up. Press Next to go on.": "Esta parte de la página no apareció. Presione Siguiente para continuar.",
  "Tap the highlighted spot to go on.": "Toque la parte resaltada para continuar.",
  "Click the highlighted spot to go on.": "Haga clic en la parte resaltada para continuar.",
  "That's it. Press Done.": "Eso es todo. Presione Listo.",
  "Got it. Press Next.": "Muy bien. Presione Siguiente.",
  "Fill this in to go on.": "Complete esto para continuar.",
  "Skip the tour": "Omitir el recorrido",
  "Skip the tutorial": "Omitir el tutorial",
  "Skip": "Omitir",
  "Back": "Atrás",
  "Done": "Listo",
  "Next": "Siguiente",

  // ── Shared messages (lib/*.ts) ───────────────────────────────────────────
  "never": "nunca",
  "just now": "justo ahora",
  "{n}m ago": "hace {n} min",
  "{n}h ago": "hace {n} h",
  "{n}d ago": "hace {n} d",
  "1 hour": "1 hora",
  "{n} hours": "{n} horas",
  "1 day": "1 día",
  "{n} days": "{n} días",
  "Open": "Abrir",
  "Urgent: {title}": "Urgente: {title}",
  "A file attached to this entry is no longer on this device.": "Un archivo adjunto a esta respuesta ya no está en este dispositivo.",
  "The server refused this entry.": "El servidor rechazó esta respuesta.",
  "Refresh the page to try again.": "Actualice la página para intentarlo de nuevo.",
  "Pull down to try again.": "Deslice hacia abajo para intentarlo de nuevo.",
  "All my sites": "Todos mis sitios",
  "1 site": "1 sitio",
  "{n} sites": "{n} sitios",
  "Find a site": "Buscar un sitio",
  "No site matches “{q}”.": "Ningún sitio coincide con “{q}”.",
  "No connection. Check the internet and try again.": "Sin conexión. Revise el internet e intente de nuevo.",
  "Back to {label}": "Volver a {label}",
  "Phone": "Teléfono",
  "Tablet": "Tableta",
  "Computer": "Computadora",
  "An international number needs 8 to 15 digits after the +.": "Un número internacional necesita de 8 a 15 dígitos después del +.",
  "Enter all 10 digits, like (212) 555-0100.": "Escriba los 10 dígitos, como (212) 555-0100.",
  "That isn't a valid US phone number.": "Ese no es un número de teléfono válido de EE. UU.",
  "A Social Security Number has nine digits.": "Un número de Seguro Social tiene nueve dígitos.",
  "That isn't a valid Social Security Number.": "Ese no es un número de Seguro Social válido.",
  "An email address has an @ in it, like name@example.com.": "Un correo electrónico lleva una @, como nombre@example.com.",
  "That isn't a complete email address (name@example.com).": "Ese correo electrónico no está completo (nombre@example.com).",
  "A CARES # has at least 4 digits.": "Un número CARES tiene al menos 4 dígitos.",
  "There's no such day. Check the month and the day.": "Ese día no existe. Revise el mes y el día.",
  "Enter the whole date: MM/DD/YYYY.": "Escriba la fecha completa: MM/DD/AAAA.",
  "That date is too long ago.": "Esa fecha es demasiado antigua.",
  "That date is in the future.": "Esa fecha está en el futuro.",
  "Choose a month and a year.": "Elija un mes y un año.",
  "That month hasn't happened yet.": "Ese mes todavía no ha llegado.",
  "This device's storage didn't answer.": "El almacenamiento de este dispositivo no respondió.",
  "This device's storage failed.": "Falló el almacenamiento de este dispositivo.",
  "Storage is blocked.": "El almacenamiento está bloqueado.",
};
export default words;
