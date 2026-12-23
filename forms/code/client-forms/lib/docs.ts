import type { L } from "./i18n";

/**
 * The documents, as data: each is its paper form's wording in English and Spanish, the
 * questions on it, and who signs. The Sign page, the server's checks, the record page and
 * the printed copy all read these, so a change here changes all four. Change a document's
 * wording? Bump its version (kept on every entry, so old ones say which wording was signed).
 *
 * {name} is the client's name, {site} the building, {address} its address on file and
 * {staffKind} "shelter staff" or "site staff".
 */

export type DocId = "activity" | "emergency" | "fitness" | "photo" | "roi" | "trip" | "fire" | "grievance" | "medical";
export type Group = "release" | "ack" | "medical";

/** Text on the document. */
export type Block =
  | { t: "p"; text: L; strong?: boolean }
  | { t: "h"; text: L }
  | { t: "list"; items: L[]; ordered?: boolean }
  | { t: "cols"; cols: { title: L; items: L[] }[] };

export type Part = "name" | "relationship" | "phone" | "email" | "phoneEmail" | "address" | "over18";
export type Opt = { value: string; label: L };
export type Cond = { field: string; is: string };

interface Base {
  id: string;
  label: L;
  hint?: L;
  required?: boolean;
  /** Half the row on a tablet or computer. */
  half?: boolean;
  showIf?: Cond;
  /** Staff answer it: shown in English on screen whatever the client's language (printed in theirs). */
  staffOnly?: boolean;
}
export type Field =
  | (Base & { kind: "text" | "textarea" | "phone" })
  | (Base & { kind: "date"; max?: "today"; maxDays?: number; minDays?: number })
  | (Base & { kind: "time" })
  | (Base & { kind: "checks" | "radio"; options: Opt[]; other?: string })
  | (Base & { kind: "yesno" })
  | (Base & { kind: "people"; parts: Part[]; max: number; min?: number; add: L });

export type Item = Block | Field;
export const isField = (i: Item): i is Field => "kind" in i;

export interface DocDef {
  id: DocId;
  group: Group;
  title: L;
  /** A few words for a column or a chip. */
  short: string;
  /** One line under the title in the staff's list. */
  about: string;
  version: string;
  /** The paper's own footer ("Last Updated November, 2015"). */
  footer?: string;
  /** The wording and the client's questions, top to bottom. */
  content: Item[];
  /** Caption under the client's signature. */
  clientCaption: L;
  /** Staff sign too (with these questions above their signature). */
  staff?: { caption: L; fields?: Field[]; title?: boolean };
  /** The client may refuse to sign (staff then sign as witness). */
  canRefuse?: boolean;
  /** Good for this many days (or until the date answered in untilField, if sooner). */
  validDays?: number;
  untilField?: string;
  /** A one-off record (a refusal), not something kept on file. */
  event?: boolean;
  /** Several can be on file at once (one per person or agency). */
  many?: boolean;
  /** How staff fill it in (English). */
  guidance?: string[];
}

const p = (en: string, es: string, strong = false): Block => ({ t: "p", text: { en, es }, ...(strong ? { strong } : {}) });
const h = (en: string, es: string): Block => ({ t: "h", text: { en, es } });
const l = (en: string, es: string): L => ({ en, es });
const ACK = p("I have read and understand the above:", "He leído y entiendo lo anterior:", true);
const CLIENT_SIG = l("Client signature", "Firma del cliente");
const TENANT_SIG = l("Tenant signature", "Firma del inquilino");
const STAFF_SIG = l("Staff signature", "Firma del personal");

export const DOCS: DocDef[] = [
  {
    id: "activity",
    group: "release",
    title: l("Activity Consent and Release", "Consentimiento y exoneración para actividades"),
    short: "Activity",
    about: "Taking part in arts, fitness, wellness and nutrition events and classes.",
    version: "2015-11",
    footer: "Last Updated November, 2015",
    content: [
      p("I, the undersigned, do hereby acknowledge that:", "Yo, el/la abajo firmante, por la presente reconozco que:"),
      p(
        "I intend to participate in Lantern Community Service Activities, which may include but not be limited to: Arts and Culture, Fitness, Health and Wellness, and Nutrition Events and Classes, and I do so of my own free will and judgement.",
        "Tengo la intención de participar en las actividades de Lantern Community Services, que pueden incluir, entre otras: eventos y clases de arte y cultura, ejercicio físico, salud y bienestar, y nutrición, y lo hago por mi propia voluntad y criterio.",
      ),
      p(
        "I realize that participation in an activity brings the possibility of injury and I accept this risk regardless of the nature of the injury and the activity in which I will participate.",
        "Entiendo que participar en una actividad conlleva la posibilidad de sufrir una lesión y acepto este riesgo sin importar la naturaleza de la lesión ni la actividad en la que participe.",
      ),
      p(
        "I agree that participation in any activity and use of any supplies or equipment is at my own discretion or judgement.",
        "Acepto que mi participación en cualquier actividad y el uso de cualquier material o equipo quedan a mi propia discreción y criterio.",
      ),
      p(
        "I have read the above and agree that by participating I am personally assuming responsibility for any injury to myself or my property as a consequence of these activities or resulting from any other reason including negligence. I hereby release and hold harmless Lantern Community Services, their officers, employees, agents and volunteers.",
        "He leído lo anterior y acepto que, al participar, asumo personalmente la responsabilidad por cualquier lesión a mi persona o daño a mi propiedad como consecuencia de estas actividades o por cualquier otra razón, incluida la negligencia. Por la presente libero de responsabilidad y eximo a Lantern Community Services, a sus directivos, empleados, agentes y voluntarios.",
      ),
      ACK,
    ],
    clientCaption: CLIENT_SIG,
  },
  {
    id: "emergency",
    group: "release",
    title: l("Emergency Contact Release", "Autorización de contactos de emergencia"),
    short: "Emergency contacts",
    about: "Who to call in an emergency, next of kin and guardians; staff may enter the apartment.",
    version: "1",
    content: [
      {
        id: "contacts",
        kind: "people",
        label: l("People to contact in an emergency", "Personas a contactar en caso de emergencia"),
        parts: ["name", "relationship", "phone"],
        min: 1,
        max: 2,
        add: l("Add another contact", "Agregar otro contacto"),
      },
      { id: "case_manager", kind: "text", label: l("Case manager", "Administrador(a) de caso"), half: true },
      { id: "case_manager_phone", kind: "phone", label: l("Case manager's phone", "Teléfono del administrador(a) de caso"), half: true },
      h("Next of kin", "Familiares más cercanos"),
      { id: "has_spouse", kind: "yesno", label: l("Do you have a spouse?", "¿Tiene cónyuge?"), required: true },
      {
        id: "spouse",
        kind: "people",
        label: l("Spouse", "Cónyuge"),
        parts: ["name", "address", "phone", "email"],
        min: 1,
        max: 1,
        add: l("Add a spouse", "Agregar cónyuge"),
        showIf: { field: "has_spouse", is: "yes" },
      },
      { id: "has_children", kind: "yesno", label: l("Do you have children? (list them in age order)", "¿Tiene hijos? (anótelos por orden de edad)"), required: true },
      {
        id: "children",
        kind: "people",
        label: l("Children", "Hijos"),
        parts: ["name", "over18", "address", "phoneEmail"],
        min: 1,
        max: 8,
        add: l("Add a child", "Agregar un hijo/hija"),
        showIf: { field: "has_children", is: "yes" },
      },
      {
        id: "parents",
        kind: "people",
        label: l("Parents (if applicable)", "Padres (si corresponde)"),
        parts: ["name", "address", "phone", "email"],
        max: 2,
        add: l("Add a parent", "Agregar un padre/madre"),
      },
      {
        id: "siblings",
        kind: "people",
        label: l("Siblings (if applicable)", "Hermanos (si corresponde)"),
        parts: ["name", "address", "phoneEmail"],
        max: 6,
        add: l("Add a sibling", "Agregar un hermano/hermana"),
      },
      {
        id: "additional",
        kind: "people",
        label: l("Additional contacts", "Contactos adicionales"),
        parts: ["name", "relationship", "address", "phone", "email"],
        max: 5,
        add: l("Add a contact", "Agregar un contacto"),
      },
      h("Guardians", "Tutores"),
      { id: "has_child_guardian", kind: "yesno", label: l("Do you have a guardian for any minor children?", "¿Tiene un tutor para alguno de sus hijos menores de edad?"), required: true },
      {
        id: "child_guardian",
        kind: "people",
        label: l("Guardian for minor children", "Tutor de los hijos menores"),
        parts: ["name", "phoneEmail"],
        min: 1,
        max: 2,
        add: l("Add a guardian", "Agregar un tutor"),
        showIf: { field: "has_child_guardian", is: "yes" },
      },
      { id: "has_own_guardian", kind: "yesno", label: l("Do you have a guardian for yourself?", "¿Tiene un tutor para usted?"), required: true },
      {
        id: "own_guardian",
        kind: "people",
        label: l("Your guardian", "Su tutor"),
        parts: ["name", "phoneEmail"],
        min: 1,
        max: 1,
        add: l("Add a guardian", "Agregar un tutor"),
        showIf: { field: "has_own_guardian", is: "yes" },
      },
      p(
        "In case of an emergency, I authorize Lantern Community Services to notify my emergency contact. I understand that staff will enter my apartment and/or provide access to other emergency personnel as needed. Should any of the above information change, I will inform my case manager immediately.",
        "En caso de emergencia, autorizo a Lantern Community Services a notificar a mi contacto de emergencia. Entiendo que el personal entrará a mi apartamento y/o dará acceso a otro personal de emergencia según sea necesario. Si alguno de los datos anteriores cambia, se lo informaré de inmediato a mi administrador(a) de caso.",
        true,
      ),
    ],
    clientCaption: l("Signature", "Firma"),
  },
  {
    id: "fitness",
    group: "release",
    title: l("Waiver and Release Form (Gym)", "Formulario de renuncia y exoneración (gimnasio)"),
    short: "Fitness",
    about: "Using the gym and its equipment.",
    version: "2015-11",
    footer: "Last Updated November, 2015",
    content: [
      p(
        "I acknowledge that use of the gym facilities and equipment requires my agreement to each of the terms of this document.",
        "Reconozco que el uso de las instalaciones y el equipo del gimnasio requiere que acepte cada uno de los términos de este documento.",
      ),
      {
        t: "list",
        ordered: true,
        items: [
          l(
            "Use of the gym involves physical exercise, sport and recreational activities that may cause injury. I understand that there is an inherent risk of injury when choosing to participate in any physical exercise, sport, wellness, and/or recreational activities. My use of the gym is a voluntary activity in all respects and I assume all risks of injury and illness that may result from such use. This includes my use of the equipment and amenities, including sponsored group activities.",
            "El uso del gimnasio implica ejercicio físico, deportes y actividades recreativas que pueden causar lesiones. Entiendo que existe un riesgo inherente de lesión al decidir participar en cualquier actividad de ejercicio físico, deporte, bienestar y/o recreación. Mi uso del gimnasio es una actividad voluntaria en todos los sentidos y asumo todos los riesgos de lesión y enfermedad que puedan resultar de dicho uso. Esto incluye mi uso del equipo y de las instalaciones, incluidas las actividades grupales patrocinadas.",
          ),
          l(
            "I do hereby fully release and discharge Lantern Community Services, their employees, their agents and their volunteers from any and all liability, claims and/or causes of action from injuries or illness. This is a complete and irrevocable release and waiver of liability for all injuries which may occur as a result of: (1) my use of all amenities and equipment in the facility and my participation in any activity, class, program, or instruction; (2) the sudden and unforeseen malfunctioning of any equipment; and (3) the instruction, training, or supervision of Lantern employees, agents, or volunteers.",
            "Por la presente libero y eximo por completo a Lantern Community Services, a sus empleados, agentes y voluntarios de toda responsabilidad, reclamación y/o causa de acción por lesiones o enfermedades. Esta es una exoneración y renuncia de responsabilidad completa e irrevocable por todas las lesiones que puedan ocurrir como resultado de: (1) mi uso de todas las instalaciones y equipos del centro y mi participación en cualquier actividad, clase, programa o instrucción; (2) el mal funcionamiento repentino e imprevisto de cualquier equipo; y (3) la instrucción, el entrenamiento o la supervisión de empleados, agentes o voluntarios de Lantern.",
          ),
          l(
            "In the event of any emergency, I authorize Lantern Community Services to secure from any licensed hospital, physical and/or medical personnel any treatment deemed necessary for my immediate care and agree that I will be responsible for payment of any and all medical services rendered.",
            "En caso de cualquier emergencia, autorizo a Lantern Community Services a obtener de cualquier hospital autorizado, personal físico y/o médico cualquier tratamiento que se considere necesario para mi atención inmediata, y acepto que seré responsable del pago de todos los servicios médicos prestados.",
          ),
          l(
            "I have been advised by Lantern Community Services to consult with a physician before I undertake any physical exercise program. I certify that I am in good health and sufficient physical condition to properly use the gym; that I have undergone a Lantern orientation on the equipment that I shall use; that I shall abide by the rules of any sponsored activities that I shall participate in; and that I shall operate the equipment in accordance with the instructions posted in the Fitness Center.",
            "Lantern Community Services me ha aconsejado consultar con un médico antes de comenzar cualquier programa de ejercicio físico. Certifico que gozo de buena salud y que tengo la condición física suficiente para usar el gimnasio de manera adecuada; que he recibido una orientación de Lantern sobre el equipo que usaré; que cumpliré con las reglas de cualquier actividad patrocinada en la que participe; y que usaré el equipo de acuerdo con las instrucciones publicadas en el Centro de Ejercicio.",
          ),
          l(
            "I acknowledge that Lantern Community Services is not responsible for any loss or theft of personal property brought to or left in the gym. I release Lantern Community Services from any liability for such loss or theft.",
            "Reconozco que Lantern Community Services no es responsable por la pérdida o el robo de pertenencias personales traídas o dejadas en el gimnasio. Libero a Lantern Community Services de toda responsabilidad por dicha pérdida o robo.",
          ),
          l(
            "I understand and agree to adhere to Lantern Community Services gym policy and rules.",
            "Entiendo y acepto cumplir con la política y las reglas del gimnasio de Lantern Community Services.",
          ),
        ],
      },
      p(
        "I have read and fully understand this Waiver and Release of Liability. I testify that I am 18 years old or older. I understand that my signed waiver will be retained in my client chart file. This document is binding upon me and my children, personal representatives and anyone else entitled to act on my behalf.",
        "He leído y entiendo completamente esta Renuncia y Exoneración de Responsabilidad. Declaro que tengo 18 años de edad o más. Entiendo que mi renuncia firmada se guardará en mi expediente de cliente. Este documento es vinculante para mí y para mis hijos, representantes personales y cualquier otra persona autorizada para actuar en mi nombre.",
        true,
      ),
    ],
    clientCaption: l("Signature", "Firma"),
  },
  {
    id: "photo",
    group: "release",
    title: l("Photo and Video Recording Release Form", "Formulario de autorización para fotografías y grabaciones de video"),
    short: "Photo & video",
    about: "Taking and using photos and video of the client. Staff sign too.",
    version: "1",
    content: [
      h("Permission to Use Photograph and Video Recording", "Permiso para usar fotografías y grabaciones de video"),
      p(
        "I grant Lantern Community Services, Inc. the right to take photographs of me and/or take video recordings of me while a client at {site}.",
        "Otorgo a Lantern Community Services, Inc. el derecho de tomarme fotografías y/o hacer grabaciones de video de mí mientras sea cliente en {site}.",
      ),
      p(
        "I also grant Lantern Community Services, Inc. the right to use or publish any photographs and/or video recordings of me and use my name in education, publicity, marketing or other materials, including use or publication in print, electronic, or in other forms of media.",
        "También otorgo a Lantern Community Services, Inc. el derecho de usar o publicar cualquier fotografía y/o grabación de video de mí, y de usar mi nombre en materiales educativos, publicitarios, de mercadeo u otros, incluido su uso o publicación en medios impresos, electrónicos o de otro tipo.",
      ),
      p(
        "I understand that I am not entitled to compensation or payment for the use of my photograph and name. I also release Lantern Community Services, Inc. from all claims whatsoever in connection with the above.",
        "Entiendo que no tengo derecho a compensación ni pago por el uso de mi fotografía y mi nombre. También libero a Lantern Community Services, Inc. de toda reclamación relacionada con lo anterior.",
      ),
      ACK,
    ],
    clientCaption: CLIENT_SIG,
    staff: { caption: STAFF_SIG, title: true },
  },
  {
    id: "roi",
    group: "release",
    title: l("Release of Information for Coordination of Care and Services Only", "Autorización de divulgación de información solo para la coordinación de atención y servicios"),
    short: "Info release",
    about: "Lets Lantern share chosen information with one person or agency, for a year.",
    version: "1",
    many: true,
    validDays: 365,
    untilField: "until",
    content: [
      p(
        "I, {name}, authorize my social services provider, Lantern Community Services, Inc. (“Lantern”) and its employees to share my information for the purposes of coordination of services and care with:",
        "Yo, {name}, autorizo a mi proveedor de servicios sociales, Lantern Community Services, Inc. (“Lantern”), y a sus empleados a compartir mi información con el fin de coordinar servicios y atención con:",
      ),
      { id: "to_name", kind: "text", label: l("Name", "Nombre"), required: true, half: true },
      { id: "to_relationship", kind: "text", label: l("Relationship to client", "Relación con el cliente"), required: true, half: true },
      { id: "to_address", kind: "text", label: l("Address", "Dirección"), half: true },
      { id: "to_phone", kind: "phone", label: l("Telephone number", "Número de teléfono"), half: true },
      {
        id: "share",
        kind: "checks",
        label: l(
          "I authorize Lantern to share the following information to the person/agency identified above for the coordination of services (check all that apply):",
          "Autorizo a Lantern a compartir la siguiente información con la persona o agencia indicada arriba para la coordinación de servicios (marque todo lo que corresponda):",
        ),
        required: true,
        options: [
          { value: "mental_health", label: l("Mental Health information", "Información de salud mental") },
          { value: "medical", label: l("Medical information", "Información médica") },
          { value: "substance", label: l("Alcohol/drug abuse treatment information", "Información sobre tratamiento por abuso de alcohol o drogas") },
          { value: "housing", label: l("Housing information", "Información de vivienda") },
          { value: "other", label: l("Other", "Otra") },
        ],
        other: "share_other",
      },
      { id: "share_other", kind: "text", label: l("Other (please specify)", "Otra (especifique)"), required: true, showIf: { field: "share", is: "other" } },
      p(
        "I understand that I may revoke this consent at any time in writing but revocation of the consent does not affect information that has previously been released.",
        "Entiendo que puedo revocar este consentimiento en cualquier momento por escrito, pero la revocación no afecta la información que ya se haya divulgado.",
      ),
      p(
        "I understand that I'm not required to sign this form and should only sign this form if I want Lantern to provide my information to the person/agency identified above.",
        "Entiendo que no estoy obligado(a) a firmar este formulario y que solo debo firmarlo si quiero que Lantern proporcione mi información a la persona o agencia indicada arriba.",
      ),
      p(
        "This authorization is valid for one year from the date of signature or until the date below.",
        "Esta autorización es válida por un año a partir de la fecha de la firma o hasta la fecha indicada abajo.",
      ),
      {
        id: "until",
        kind: "date",
        label: l("Valid until", "Válida hasta"),
        hint: l("Leave it blank for one year.", "Déjelo en blanco para un año."),
        minDays: 1,
        maxDays: 365,
        half: true,
      },
    ],
    clientCaption: CLIENT_SIG,
  },
  {
    id: "trip",
    group: "release",
    title: l("Trip Consent and Release", "Consentimiento y exoneración para excursiones"),
    short: "Trip",
    about: "Going on voluntary trips Lantern organizes.",
    version: "2015-11",
    footer: "Last Updated November, 2015",
    content: [
      p(
        "I, {name}, acknowledge that, from time to time, I may choose to participate in voluntary trips organized by Lantern Community Services. I waive any and all claims, rights or causes of action of any kind whatsoever against Lantern Community Services or its employees or agents that may arise out of such voluntary trips.",
        "Yo, {name}, reconozco que, de vez en cuando, puedo optar por participar en excursiones voluntarias organizadas por Lantern Community Services. Renuncio a toda reclamación, derecho o causa de acción de cualquier tipo contra Lantern Community Services o sus empleados o agentes que pueda surgir de dichas excursiones voluntarias.",
      ),
    ],
    clientCaption: CLIENT_SIG,
  },
  {
    id: "fire",
    group: "ack",
    title: l("Fire Safety/Self-preservation Information", "Información sobre seguridad contra incendios y autoprotección"),
    short: "Fire safety",
    about: "Going over what to do in a fire and showing the nearest exits. Staff sign too.",
    version: "2019-04-11",
    footer: "Created 4.11.19",
    content: [
      p("EXIT MAPS ARE LOCATED ON EACH FLOOR.", "HAY MAPAS DE SALIDA EN CADA PISO.", true),
      p(
        "In the event of a fire/emergency stay calm. Notify security or staff immediately. Follow the instructions of security staff and Fire Department personnel.",
        "En caso de incendio o emergencia, mantenga la calma. Avise de inmediato a seguridad o al personal. Siga las instrucciones del personal de seguridad y del Departamento de Bomberos.",
      ),
      {
        t: "cols",
        cols: [
          {
            title: l("If the fire is IN your apartment:", "Si el incendio está EN su apartamento:"),
            items: [
              l("Close the door to the room where the fire is and leave the apartment.", "Cierre la puerta del cuarto donde está el fuego y salga del apartamento."),
              l("Make sure EVERYONE exits with you.", "Asegúrese de que TODOS salgan con usted."),
              l("Take your keys and close, but do not lock, your apartment door.", "Lleve sus llaves y cierre la puerta de su apartamento, pero no le ponga llave."),
              l("Alert people on your floor by knocking on doors on your way to the exit.", "Avise a las personas de su piso tocando las puertas camino a la salida."),
              l("Use the STAIRWELL to leave the building. DO NOT USE THE ELEVATOR!", "Use las ESCALERAS para salir del edificio. ¡NO USE EL ELEVADOR!"),
            ],
          },
          {
            title: l("If the fire is NOT in your apartment:", "Si el incendio NO está en su apartamento:"),
            items: [
              l("Stay inside your apartment and listen for instructions from firefighters unless conditions become dangerous.", "Quédese dentro de su apartamento y esté atento(a) a las instrucciones de los bomberos, a menos que las condiciones se vuelvan peligrosas."),
              l(
                "If you MUST exit, feel the apartment door and doorknob for heat. If they are not hot, open the door slightly and check the hallway for smoke, heat, or fire.",
                "Si TIENE que salir, toque la puerta y la perilla para ver si están calientes. Si no lo están, abra la puerta un poco y revise si hay humo, calor o fuego en el pasillo.",
              ),
              l(
                "If you cannot safely exit your apartment call 911 and tell them your address, floor, apartment number, and the number of people in your apartment.",
                "Si no puede salir de su apartamento de forma segura, llame al 911 y dé su dirección, piso, número de apartamento y el número de personas que hay en su apartamento.",
              ),
              l(
                "Seal the doors to your apartment with wet towels or sheets, and seal air ducts or other openings where smoke may enter.",
                "Selle las puertas de su apartamento con toallas o sábanas mojadas, y tape los ductos de aire u otras aberturas por donde pueda entrar el humo.",
              ),
              l("Open windows a few inches at top and bottom unless flames and smoke are entering.", "Abra las ventanas unas pulgadas por arriba y por abajo, a menos que estén entrando llamas o humo."),
              l("Do not break any windows.", "No rompa ninguna ventana."),
              l(
                "If conditions in the apartment feel life threatening, open a window and wave a towel or sheet to firefighters.",
                "Si siente que las condiciones en el apartamento ponen su vida en peligro, abra una ventana y agite una toalla o sábana para que lo vean los bomberos.",
              ),
              l(
                "If smoke conditions worsen before help arrives, get down on the floor and take short breaths through your nose.",
                "Si el humo empeora antes de que llegue la ayuda, agáchese en el piso y respire de forma corta por la nariz.",
              ),
            ],
          },
        ],
      },
      h("Non-fire emergencies", "Emergencias que no son incendios"),
      {
        t: "list",
        ordered: true,
        items: [
          l("Contact security.", "Comuníquese con seguridad."),
          l(
            "Follow directions of security or emergency personnel. This may include, but is not limited to, evacuation of the building, moving to a different floor or staying in your apartment.",
            "Siga las indicaciones del personal de seguridad o de emergencia. Esto puede incluir, entre otras cosas, evacuar el edificio, ir a otro piso o quedarse en su apartamento.",
          ),
        ],
      },
      p(
        "I have reviewed the fire safety/self-preservation information with LCS staff and have been shown the closest emergency exits to my apartment.",
        "He revisado la información sobre seguridad contra incendios y autoprotección con el personal de LCS y me han mostrado las salidas de emergencia más cercanas a mi apartamento.",
        true,
      ),
    ],
    clientCaption: TENANT_SIG,
    staff: { caption: STAFF_SIG },
  },
  {
    id: "grievance",
    group: "ack",
    title: l("Tenant Grievance Acknowledgement Form", "Formulario de reconocimiento del proceso de quejas del inquilino"),
    short: "Grievance",
    about: "How to make a complaint, and the agencies the client can call. Staff sign too.",
    version: "1",
    content: [
      p(
        "It is the policy of Lantern to ensure that all clients have an accessible means of making grievances known concerning services provided at the building, building environment, or related issues. Grievance is defined as a complaint requiring administrative intervention.",
        "Es política de Lantern garantizar que todos los clientes tengan un medio accesible para dar a conocer sus quejas sobre los servicios que se prestan en el edificio, el entorno del edificio o asuntos relacionados. Una queja se define como un reclamo que requiere la intervención de la administración.",
      ),
      p(
        "We invite and encourage discussion and resolution directly between client or significant others and our staff. The informal process for addressing a grievance involves speaking with our staff and may include bringing the matter to the attention of the Program Director. All staff members are required to assist a client by discussing a complaint sensitively and promptly, and by obtaining information providing clarification which might help to resolve the concerns expressed. It is expected that individuals will experience no ill effects as a result of a grievance initiation. We recognize that there may be circumstances which preclude handling grievances on an informal level and we do not consider these efforts prerequisite to initiating the formal procedure with the completion of the Tenant Grievance Form.",
        "Invitamos y alentamos el diálogo y la resolución directa entre el cliente o sus allegados y nuestro personal. El proceso informal para atender una queja consiste en hablar con nuestro personal y puede incluir presentar el asunto al Director(a) del Programa. Todo el personal debe ayudar al cliente hablando de su queja con sensibilidad y prontitud, y obteniendo información que aclare la situación y pueda ayudar a resolver las inquietudes expresadas. Se espera que nadie sufra consecuencias negativas por presentar una queja. Reconocemos que puede haber circunstancias que impidan atender una queja de manera informal, y no consideramos estos esfuerzos un requisito previo para iniciar el procedimiento formal llenando el Formulario de Quejas del Inquilino.",
      ),
      p(
        "When a client feels that satisfactory resolution has not been reached through the Informal Process, or if the client feels that the complaint cannot be addressed in that manner, the Formal Grievance Process should be initiated. Any staff member approached with a complaint should help the client complete a Grievance Form and forward the form to the appropriate supervisor.",
        "Cuando un cliente sienta que no se ha llegado a una resolución satisfactoria mediante el proceso informal, o si siente que la queja no puede atenderse de esa manera, se debe iniciar el Proceso Formal de Quejas. Cualquier miembro del personal a quien se le presente una queja debe ayudar al cliente a llenar un Formulario de Quejas y enviarlo al supervisor correspondiente.",
      ),
      p(
        "All grievances will be reviewed by a senior staff members within ten days of the date of receiving a written grievance report. If the grievance involves the Program Director, another senior staff member will review the grievance. Because quality of treatment of all clients is the concern of everyone employed at LCS, all staff members are expected to assist a client in initiating a grievance upon request of the client.",
        "Todas las quejas serán revisadas por un miembro del personal de alto nivel dentro de los diez días a partir de la fecha en que se reciba el informe de queja por escrito. Si la queja involucra al Director(a) del Programa, la revisará otro miembro del personal de alto nivel. Como la calidad del trato a todos los clientes es responsabilidad de todos los empleados de LCS, se espera que todo el personal ayude al cliente a iniciar una queja cuando el cliente lo solicite.",
      ),
      p(
        "A client may also contact any of the following agencies to raise concerns regarding LCS:",
        "El cliente también puede comunicarse con cualquiera de las siguientes agencias para expresar sus inquietudes sobre LCS:",
      ),
      {
        t: "list",
        items: [
          l("NYS Office of Mental Health: dial 311", "NYS Office of Mental Health (Oficina de Salud Mental del Estado de NY): marque 311"),
          l("NYC Department of Health and Mental Hygiene: dial 311", "NYC Department of Health and Mental Hygiene (Departamento de Salud e Higiene Mental de NYC): marque 311"),
          l("NYS Justice Center for the Protection of People with Special Needs: (800) 624-4143", "NYS Justice Center for the Protection of People with Special Needs (Centro de Justicia para la Protección de Personas con Necesidades Especiales): (800) 624-4143"),
          l("Legal Aid: (212) 577-3300", "Legal Aid (Ayuda Legal): (212) 577-3300"),
          l("MFY Legal Services: (212) 475-8000", "MFY Legal Services (Servicios Legales MFY): (212) 475-8000"),
          l("US Department of Housing and Urban Development: (212) 264-8000", "US Department of Housing and Urban Development (Departamento de Vivienda y Desarrollo Urbano de EE. UU.): (212) 264-8000"),
          l("NYC HIV and AIDS Services Administration: (212) 971-0626", "NYC HIV and AIDS Services Administration (Administración de Servicios para el VIH y el SIDA de NYC): (212) 971-0626"),
          l("NYC Department of Homeless Services: (212) 361-8000", "NYC Department of Homeless Services (Departamento de Servicios para Personas sin Hogar de NYC): (212) 361-8000"),
          l("NYC Administration of Children's Services: (212) 341-0900", "NYC Administration for Children's Services (Administración de Servicios para Niños de NYC): (212) 341-0900"),
        ],
      },
      p("I have read the above and understand the process by which I may file a grievance.", "He leído lo anterior y entiendo el proceso mediante el cual puedo presentar una queja.", true),
    ],
    clientCaption: CLIENT_SIG,
    staff: { caption: STAFF_SIG },
  },
  {
    id: "medical",
    group: "medical",
    title: l("Medical Refusal Form", "Formulario de rechazo de atención médica"),
    short: "Medical refusal",
    about: "A client offered medical evaluation or transport says no. EMS is still called.",
    version: "1",
    event: true,
    canRefuse: true,
    guidance: [
      "Use this form when a client is offered medical evaluation, referral, or transportation for a health-related concern and refuses. Complete it as soon as possible after the refusal.",
      "EMS must be called regardless when a client is feeling ill or there is a medical concern, even if the client says they don't want medical assistance. The client should not go back to the dorm or room while feeling ill or while staff still have concerns for their health or safety. Notify a supervisor right away and follow emergency procedures.",
      "Write only what you saw, what the client said, and what staff did. Be objective, specific and timely; don't diagnose, guess, or use judgmental language.",
      "Go over the refusal wording with the client. If they want to, write their reason in their own words.",
      "If the client won't sign, tick “Client refused to sign”; your signature is the staff witness.",
      "Afterwards, follow site procedure for notification, incident reporting and filing. This form doesn't replace emergency response, a required incident report, or supervisor direction.",
    ],
    content: [
      { id: "refusal_date", staffOnly: true, kind: "date", label: l("Date of the refusal", "Fecha del rechazo"), required: true, half: true, max: "today" },
      { id: "refusal_time", staffOnly: true, kind: "time", label: l("Time", "Hora"), required: true, half: true },
      {
        id: "reasons",
        staffOnly: true,
        kind: "checks",
        label: l("Reason for medical referral", "Motivo de la referencia médica"),
        required: true,
        options: [
          { value: "mental", label: l("Mental Health Concern", "Problema de salud mental") },
          { value: "physical", label: l("Physical Health Concern", "Problema de salud física") },
          { value: "substance", label: l("Substance Use Concern", "Problema por uso de sustancias") },
        ],
      },
      {
        id: "requested_by",
        staffOnly: true,
        kind: "radio",
        label: l("Requested by", "Solicitado por"),
        required: true,
        options: [
          { value: "client", label: l("Client", "Cliente") },
          { value: "staff", label: l("Staff", "Personal") },
          { value: "security", label: l("Security", "Seguridad") },
          { value: "other", label: l("Other", "Otro") },
        ],
        other: "requested_by_other",
      },
      { id: "requested_by_other", staffOnly: true, kind: "text", label: l("Who?", "¿Quién?"), required: true, showIf: { field: "requested_by", is: "other" } },
      {
        id: "description",
        staffOnly: true,
        kind: "textarea",
        label: l("Brief description of the incident or medical concern", "Breve descripción del incidente o problema médico"),
        hint: l("What happened, what you saw, what the client said and the help offered.", "Lo que pasó, lo que vio el personal, lo que dijo el cliente y la ayuda que se ofreció."),
        required: true,
      },
      h("Refusal of Medical Assistance", "Rechazo de asistencia médica"),
      p(
        "I, the undersigned, have been advised by {staffKind} that I may require medical evaluation or assistance. I understand that Emergency Medical Services (EMS) will be called regardless of my refusal so that trained medical personnel can assess the situation. I have been offered the opportunity to be referred to or transported to a medical facility for evaluation or treatment and I am choosing to refuse.",
        "Yo, el/la abajo firmante, he sido informado(a) por {staffKind} de que podría necesitar una evaluación o asistencia médica. Entiendo que se llamará a los Servicios Médicos de Emergencia (EMS) aunque yo me niegue, para que personal médico capacitado pueda evaluar la situación. Se me ha ofrecido la oportunidad de ser referido(a) o trasladado(a) a un centro médico para una evaluación o tratamiento, y decido rechazarla.",
      ),
      p("I understand that by refusing medical assistance:", "Entiendo que, al rechazar la asistencia médica:"),
      {
        t: "list",
        items: [
          l("I am responsible for any health consequences that may occur as a result.", "Soy responsable de cualquier consecuencia para mi salud que pueda ocurrir como resultado."),
          l("Site staff are not medical professionals and cannot diagnose or treat medical conditions.", "El personal del sitio no está compuesto por profesionales médicos y no puede diagnosticar ni tratar afecciones médicas."),
          l("This refusal will be documented and reported to providers as necessary.", "Este rechazo quedará documentado y se informará a los proveedores según sea necesario."),
        ],
      },
      {
        id: "statement",
        kind: "textarea",
        label: l("Client statement: “I am refusing medical assistance because…”", "Declaración del cliente: “Rechazo la asistencia médica porque…”"),
      },
    ],
    clientCaption: CLIENT_SIG,
    staff: {
      caption: STAFF_SIG,
      title: true,
      fields: [
        { id: "supervisor_notified", kind: "yesno", label: l("Supervisor notified", "Se notificó al supervisor"), required: true },
        { id: "supervisor_name", kind: "text", label: l("Supervisor's name", "Nombre del supervisor"), required: true, half: true, showIf: { field: "supervisor_notified", is: "yes" } },
        { id: "supervisor_time", kind: "time", label: l("Time notified", "Hora de la notificación"), required: true, half: true, showIf: { field: "supervisor_notified", is: "yes" } },
        {
          id: "observed",
          kind: "checks",
          label: l("For staff use only (tick all that apply)", "Solo para uso del personal (marque todo lo que corresponda)"),
          options: [
            { value: "understood", label: l("Client appeared to understand the risks of refusal", "El cliente pareció entender los riesgos de rechazar la atención") },
            { value: "oriented", label: l("Client was alert and oriented to person, place, and time", "El cliente estaba alerta y orientado en persona, lugar y tiempo") },
            { value: "influence", label: l("Client appeared under the influence at the time of refusal", "El cliente parecía estar bajo los efectos de alguna sustancia al momento del rechazo") },
            { value: "advised", label: l("Client was verbally advised to seek care if condition worsens", "Se le aconsejó verbalmente al cliente buscar atención si su condición empeora") },
          ],
        },
        { id: "language_help", kind: "text", label: l("Interpreter or language help used, if any", "Intérprete o ayuda con el idioma utilizada, si la hubo") },
      ],
    },
  },
];

export const DOC: Record<DocId, DocDef> = Object.fromEntries(DOCS.map((d) => [d.id, d])) as Record<DocId, DocDef>;
export const DOC_IDS = DOCS.map((d) => d.id);
export const isDocId = (v: unknown): v is DocId => typeof v === "string" && v in DOC;

/** Documents kept on file for each client (everything but the one-off refusal). */
export const ON_FILE = DOCS.filter((d) => !d.event);

export const GROUPS: { id: Group; label: string }[] = [
  { id: "release", label: "Releases" },
  { id: "ack", label: "Acknowledgements" },
  { id: "medical", label: "Medical" },
];

/** Every question on a document, the staff's included. */
export const fieldsOf = (d: DocDef): Field[] => [...d.content.filter(isField), ...(d.staff?.fields ?? [])];

export type Answers = Record<string, unknown>;
export type Person = Partial<Record<Part, string | boolean>>;

export function visible(f: Field, a: Answers): boolean {
  if (!f.showIf) return true;
  const v = a[f.showIf.field];
  return Array.isArray(v) ? v.includes(f.showIf.is) : v === f.showIf.is;
}

export const PART_LABEL: Record<Part, L> = {
  name: { en: "Name", es: "Nombre" },
  relationship: { en: "Relationship", es: "Relación" },
  phone: { en: "Phone number", es: "Número de teléfono" },
  email: { en: "Email address", es: "Correo electrónico" },
  phoneEmail: { en: "Phone number or email", es: "Teléfono o correo electrónico" },
  address: { en: "Address", es: "Dirección" },
  over18: { en: "Over 18", es: "Mayor de 18 años" },
};
