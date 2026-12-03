// Example data for the concepts. Every person here is made up.

export const SITES = [
  { id: "amber", name: "Amber Hall", type: "Supportive", residents: 27, toCheck: 27, addr: "Supportive housing · 54 units", hue: 0 },
  { id: "audubon", name: "Audubon Hall", type: "Supportive", residents: 31, toCheck: 12, addr: "Supportive housing · 40 units", hue: 1 },
  { id: "cedar", name: "Cedar Hall", type: "Shelter", residents: 48, toCheck: 0, addr: "Shelter · 52 beds", hue: 2 },
  { id: "clover", name: "Clover Hall", type: "Supportive", residents: 22, toCheck: 4, addr: "Supportive housing · 30 units", hue: 3 },
  { id: "euclid", name: "Euclid-Glenmore", type: "Shelter", residents: 64, toCheck: 9, addr: "Shelter · 70 beds", hue: 4 },
];

export const RES = [
  { n: "Hana Kowalczyk", u: "1A", site: "Amber Hall", st: "check", tag: "High acuity", last: "None in 2 days", moved: "Jul 26, 2021" },
  { n: "Emeka Okonkwo", u: "1B", site: "Amber Hall", st: "check", tag: "High acuity", last: "Wellness · Nov 30", moved: "Jun 5, 2023" },
  { n: "Ulises Grantham", u: "1D", site: "Amber Hall", st: "here", last: "Hot Foods · today", moved: "Sep 23, 2022" },
  { n: "Farah Okonkwo", u: "1E", site: "Amber Hall", st: "here", last: "Hot Foods · today", moved: "Mar 9, 2025" },
  { n: "Delphine Esterhazy", u: "1F", site: "Amber Hall", st: "away", last: "Encounter · Nov 28", moved: "Sep 28, 2026" },
  { n: "Odette Dunmore", u: "2A", site: "Amber Hall", st: "here", last: "Incentives · Dec 1", moved: "May 23, 2022" },
  { n: "Avery Lindqvist", u: "2C", site: "Amber Hall", st: "check", last: "None in 3 days", moved: "Oct 17, 2026" },
  { n: "Odette Fairbanks", u: "2D", site: "Amber Hall", st: "here", last: "Hot Foods · today", moved: "Jan 16, 2024" },
  { n: "Marisol Achterberg", u: "3A", site: "Amber Hall", st: "here", last: "Wellness · Nov 24", moved: "Feb 2, 2020" },
  { n: "Tobias Nwachukwu", u: "101", site: "Audubon Hall", st: "here", last: "Hot Foods · today", moved: "Aug 11, 2023" },
  { n: "Greta Halvorsen", u: "102", site: "Audubon Hall", st: "check", tag: "New", last: "Move-in · Nov 29", moved: "Nov 29, 2026" },
  { n: "Ines Valderrama", u: "104", site: "Audubon Hall", st: "here", last: "Encounter · Dec 1", moved: "Apr 4, 2024" },
  { n: "Kwame Asante-Bello", u: "107", site: "Audubon Hall", st: "away", last: "Hospital · Nov 27", moved: "Dec 19, 2021" },
  { n: "Lior Castellanos", u: "B2", site: "Cedar Hall", st: "here", tag: "New", last: "Intake · today", moved: "Dec 2, 2026" },
  { n: "Priya Raghunathan", u: "B4", site: "Cedar Hall", st: "here", last: "Hot Foods · today", moved: "Oct 3, 2026" },
  { n: "Wendell Oyelaran", u: "C1", site: "Cedar Hall", st: "here", last: "Incentives · today", moved: "Sep 14, 2026" },
];

export const STATUS = {
  here: { label: "Still here", short: "Here", cls: "st-here" },
  check: { label: "Needs check-in", short: "Check in", cls: "st-check" },
  away: { label: "Away", short: "Away", cls: "st-away" },
};

export const FORMS = [
  { id: "hot", name: "Hot Foods", icon: "utensils", cat: "Daily", desc: "Record meals served", key: "A", last: "12:10 PM today", hue: 2 },
  { id: "incident", name: "Incident report", icon: "alert", cat: "Incidents", desc: "Something happened at a site", key: "B", last: "Yesterday", hue: 7 },
  { id: "wellness", name: "Wellness assessment", icon: "heart", cat: "Case management", desc: "Due for 4 residents", key: "C", last: "Nov 30", hue: 5 },
  { id: "encounter", name: "Encounters", icon: "pin", cat: "Outreach", desc: "Log time spent with a resident", key: "D", last: "Dec 1", hue: 4 },
  { id: "event", name: "Event requests", icon: "calendar", cat: "Operations", desc: "Plan an event or book a room", key: "E", last: "Nov 26", hue: 0 },
  { id: "incentives", name: "Incentives", icon: "star", cat: "Daily", desc: "Hand out an incentive", key: "F", last: "Today", hue: 6 },
  { id: "inspection", name: "Unit inspection", icon: "clipboard", cat: "Operations", desc: "Walk through a unit", key: "G", last: "Nov 20", hue: 1 },
  { id: "petty", name: "Petty cash", icon: "wallet", cat: "Finance", desc: "Receipts and hand-overs", key: "H", last: "Nov 18", hue: 3 },
];

export const NEEDS = [
  { id: "n1", kind: "check", icon: "users", t: "27 residents at Amber Hall need a check-in", short: "Amber Hall check-ins", d: "No form activity in 2 days. Keep or archive each one.", site: "Amber Hall", when: "Today", action: "Review" },
  { id: "n2", kind: "sign", icon: "pen", t: "2 incident reports are waiting for your sign-off", short: "2 reports to sign", d: "Audubon Hall · filed by Tanya Reyes and Jo Moreno", site: "Audubon Hall", when: "2h ago", action: "Sign" },
  { id: "n3", kind: "event", icon: "calendar", t: "Holiday dinner at Clover Hall needs your approval", short: "Holiday dinner approval", d: "Event request · Fri, Dec 18 · 5:00 PM · 40 guests", site: "Clover Hall", when: "Yesterday", action: "Approve" },
  { id: "n4", kind: "due", icon: "heart", t: "Wellness assessments are due for 4 residents", short: "4 wellness assessments", d: "Cedar Hall · due Friday", site: "Cedar Hall", when: "This week", action: "Open" },
];

export const EVENTS = [
  { day: "Mon", date: "7", mon: "Dec", t: "Event requests review", meta: "10:00 AM · Main Office, Room 2" },
  { day: "Fri", date: "11", mon: "Dec", t: "Unit inspections", meta: "All day · Euclid-Glenmore" },
  { day: "Fri", date: "18", mon: "Dec", t: "Holiday dinner", meta: "5:00 PM · Clover Hall · waiting for approval" },
];

export const ACTIVITY = [
  { who: "You", t: "recorded Hot Foods at Amber Hall", meta: "46 meals", when: "12:10 PM" },
  { who: "Tanya Reyes", t: "filed an incident report at Audubon Hall", meta: "Fall in lobby", when: "11:02 AM" },
  { who: "Marco Diaz", t: "moved Lior Castellanos into Cedar Hall", meta: "Bed B2", when: "9:40 AM" },
  { who: "You", t: "approved Clover Hall movie night", meta: "Event request", when: "Yesterday" },
];

export const INCIDENT_TYPES = ["Fall", "Medical emergency", "Behaviour", "Property damage", "Police called", "Other"];

export const hash = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};
