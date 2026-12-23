/**
 * The staff links (Anish's "Links List" in Lantern Forms Updates → Resources, Dec 2026).
 * A new site also needs its address in form.json "links", or it won't open.
 */
export type GroupId = "lcs" | "property" | "funders" | "nyc" | "nys" | "us";
export interface Link { title: string; url: string }
export interface Group { id: GroupId; label: string; blurb: string; links: Link[] }

export const GROUPS: Group[] = [
  {
    "id": "lcs",
    "label": "Lantern systems",
    "blurb": "Lantern's own tools: pay, help desk, reviews, training.",
    "links": [
      {
        "title": "ADP",
        "url": "https://online.adp.com/signin/v1/?APPID=WFNPortal&productId=80e309c3-7085-bae1-e053-3505430b5495&returnURL=https://workforcenow.adp.com/&callingAppId=WFN&TARGET=-SM-https://workforcenow.adp.com/theme/unified.html"
      },
      {
        "title": "Help Desk",
        "url": "https://forms.lanterncommunity.org/lantern-helpdesk/"
      },
      {
        "title": "Quantum Workplace",
        "url": "https://identity.quantumworkplace.com/Account/Login"
      },
      {
        "title": "Relias Training",
        "url": "https://lanterncs.training.reliaslearning.com/"
      }
    ]
  },
  {
    "id": "property",
    "label": "Property management",
    "blurb": "Leasing, rent and building compliance.",
    "links": [
      {
        "title": "DocuSign",
        "url": "https://dsucustomers.docusign.com/"
      },
      {
        "title": "RentCafe",
        "url": "https://www.rentcafe.com/login"
      },
      {
        "title": "RentCafe Site Manager",
        "url": "https://sitemanager.rentcafe.com/sitemanager/login.aspx"
      },
      {
        "title": "SiteCompli",
        "url": "https://clients.sitecompli.com/"
      },
      {
        "title": "Yardi Breeze",
        "url": "https://100085268.breeze.cafe/content/login#/appaccess/login"
      }
    ]
  },
  {
    "id": "funders",
    "label": "Funder systems",
    "blurb": "City and state portals our programs report to.",
    "links": [
      {
        "title": "Access HRA",
        "url": "https://a069-access.nyc.gov/accesshra/"
      },
      {
        "title": "Access HRA Provider Portal",
        "url": "https://a069-access.nyc.gov/hrapartners/"
      },
      {
        "title": "DOHMH CUCS Trainings",
        "url": "https://cucsdohmh.learnupon.com/users/sign_in?next=%2Fdashboard"
      },
      {
        "title": "DSS MyApps (HRA CAPS & HASA Web)",
        "url": "https://myapplications.microsoft.com/hra.nyc.gov"
      },
      {
        "title": "HASA e2HRA",
        "url": "https://hasa.e2hra.org/"
      },
      {
        "title": "NYCMED (DOHMH LOS & Maven)",
        "url": "https://a816-healthpsi.nyc.gov/NYCMED/Account/Login"
      },
      {
        "title": "OMH CAIRS",
        "url": "https://mhprovider.omh.ny.gov/websalute/legal.asp"
      },
      {
        "title": "OMH PCS",
        "url": "https://omh.ny.gov/omhweb/pcs/submissions/"
      },
      {
        "title": "OMH PSYCKES",
        "url": "https://omh.ny.gov/omhweb/psyckes_medicaid/"
      }
    ]
  },
  {
    "id": "nyc",
    "label": "New York City",
    "blurb": "City agencies, benefits, courts, crisis and mental health services.",
    "links": [
      {
        "title": "IDNYC",
        "url": "https://www.nyc.gov/site/idnyc/index.page"
      },
      {
        "title": "NYC 311",
        "url": "https://portal.311.nyc.gov/"
      },
      {
        "title": "NYC 988: Crisis & Suicide Lifeline",
        "url": "https://nyc988.cityofnewyork.us/en/"
      },
      {
        "title": "NYC Administration for Children's Services (ACS)",
        "url": "https://www.nyc.gov/site/acs/index.page"
      },
      {
        "title": "NYC Adult Protective Services (APS)",
        "url": "https://www.nyc.gov/site/hra/help/adult-protective-services.page"
      },
      {
        "title": "NYC Affordable Housing Services",
        "url": "https://www.nyc.gov/site/hra/help/affordable-housing.page"
      },
      {
        "title": "NYC Board of Elections (BOE)",
        "url": "https://vote.nyc/"
      },
      {
        "title": "NYC Burial Assistance",
        "url": "https://www.nyc.gov/site/hra/help/burial-assistance.page"
      },
      {
        "title": "NYC Career Services",
        "url": "https://www.nyc.gov/site/hra/help/career-services.page"
      },
      {
        "title": "NYC Cash Assistance",
        "url": "https://www.nyc.gov/site/hra/help/cash-assistance.page"
      },
      {
        "title": "NYC Child & Adolescent Mental Health Services",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/child-and-adolescent-mental-health-services.page"
      },
      {
        "title": "NYC Child Care Benefits",
        "url": "https://www.nyc.gov/site/hra/help/child-care-benefits.page"
      },
      {
        "title": "NYC Child Support Services",
        "url": "https://www.nyc.gov/site/hra/help/child-support-services.page"
      },
      {
        "title": "NYC Children's Single Point of Access (CSPOA)",
        "url": "https://www.nyc.gov/site/doh/providers/resources/mental-illness-childrens-single-point-of-access.page"
      },
      {
        "title": "NYC CityFHEPS",
        "url": "https://www.nyc.gov/site/hra/help/cityfheps.page"
      },
      {
        "title": "NYC Civil Court",
        "url": "https://www.nycourts.gov/new-york-city-civil-court"
      },
      {
        "title": "NYC Continuum of Care (CoC)",
        "url": "https://www.nyc.gov/site/nycccoc/index.page"
      },
      {
        "title": "NYC CoC Coordinated Assessment and Placement System (CAPS) Resources",
        "url": "https://www.nyc.gov/site/nycccoc/caps/caps.page"
      },
      {
        "title": "NYC CoC Homeless Management Information Systems (HMIS) Resources",
        "url": "https://www.nyc.gov/site/nycccoc/hmis/hmis.page"
      },
      {
        "title": "NYC Commission on Human Rights (CCHR)",
        "url": "https://www.nyc.gov/site/cchr/index.page"
      },
      {
        "title": "NYC Consumer & Worker Protection (DCWP)",
        "url": "https://www.nyc.gov/site/dca/index.page"
      },
      {
        "title": "NYC Criminal Court",
        "url": "https://www.nycourts.gov/new-york-city-criminal-court"
      },
      {
        "title": "NYC Crisis Services",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/988.page"
      },
      {
        "title": "NYC Crisis Services & Mental Health: Mobile Crisis Teams",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/crisis-emergency-services-mobile-crisis-teams.page"
      },
      {
        "title": "NYC Crisis Support & Respite Centers",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/crisis-emergency-services-respite-centers.page"
      },
      {
        "title": "NYC Department of Correction (DOC)",
        "url": "https://www.nyc.gov/site/doc/index.page"
      },
      {
        "title": "NYC DOC Inmate Lookup",
        "url": "https://a073-ils-web.nyc.gov/inmatelookup/pages/home/home.jsf"
      },
      {
        "title": "NYC Department of Cultural Affairs (DCA)",
        "url": "https://www.nyc.gov/site/dcla/index.page"
      },
      {
        "title": "NYC Department of Health & Mental Hygiene (DOHMH)",
        "url": "https://www.nyc.gov/site/doh/index.page"
      },
      {
        "title": "NYC Department of Homeless Services (DHS)",
        "url": "https://www.nyc.gov/site/dhs/index.page"
      },
      {
        "title": "NYC Department of Social Services (DSS)",
        "url": "https://www.nyc.gov/site/dss/index.page"
      },
      {
        "title": "NYC Department of Veteran Services (DVA)",
        "url": "https://www.nyc.gov/site/veterans/index.page"
      },
      {
        "title": "NYC Department of Youth & Community Development (DYCD)",
        "url": "https://www.nyc.gov/site/dycd/index.page"
      },
      {
        "title": "NYC Disability Access",
        "url": "https://www.nyc.gov/site/hra/help/disability-access.page"
      },
      {
        "title": "NYC Domestic Violence Support",
        "url": "https://www.nyc.gov/site/hra/help/domestic-violence-support.page"
      },
      {
        "title": "NYC EBT Card Services",
        "url": "https://www.nyc.gov/site/hra/help/ebt-card-services.page"
      },
      {
        "title": "NYC Energy Assistance",
        "url": "https://www.nyc.gov/site/hra/help/energy-assistance.page"
      },
      {
        "title": "NYC Fair Housing",
        "url": "https://www.nyc.gov/site/fairhousing/index.page"
      },
      {
        "title": "NYC Family Court",
        "url": "https://www.nycourts.gov/new-york-city-family-court"
      },
      {
        "title": "NYC Food Assistance",
        "url": "https://www.nyc.gov/site/hra/help/food-assistance.page"
      },
      {
        "title": "NYC Health + Hospitals",
        "url": "https://www.nychealthandhospitals.org/"
      },
      {
        "title": "NYC HIV/AIDS Services (HASA)",
        "url": "https://www.nyc.gov/site/hra/help/hiv-aids-services.page"
      },
      {
        "title": "NYC Homebase",
        "url": "https://www.nyc.gov/site/hra/help/homebase.page"
      },
      {
        "title": "NYC Homeless Prevention",
        "url": "https://www.nyc.gov/site/hra/help/homelessness-prevention.page"
      },
      {
        "title": "NYC Housing Authority (NYCHA)",
        "url": "https://www.nyc.gov/site/nycha/index.page"
      },
      {
        "title": "NYC Housing Connect",
        "url": "https://housingconnect.nyc.gov/PublicWeb/"
      },
      {
        "title": "NYC Housing Court",
        "url": "https://www.nycourts.gov/new-york-city-housing-court"
      },
      {
        "title": "NYC Housing Preservation & Development (HPD)",
        "url": "https://www.nyc.gov/site/hpd/index.page"
      },
      {
        "title": "NYC Human Resources Administration (HRA)",
        "url": "https://www.nyc.gov/site/hra/index.page"
      },
      {
        "title": "NYC Immigrant Resources",
        "url": "https://www.nyc.gov/site/immigrants/index.page"
      },
      {
        "title": "NYC Legal Assistance",
        "url": "https://www.nyc.gov/site/hra/help/legal-assistance.page"
      },
      {
        "title": "NYC LGBTQI Resources",
        "url": "https://www.nyc.gov/site/hra/help/lgbtqi.page"
      },
      {
        "title": "NYC Mayor's Office for People with Disabilities (MOPD)",
        "url": "https://www.nyc.gov/site/mopd/index.page"
      },
      {
        "title": "NYC Mayor's Office of Animal Welfare (MOAW)",
        "url": "https://www.nyc.gov/site/animalwelfare/index.page"
      },
      {
        "title": "NYC Mayor's Office of Child Care and Early Childhood Education (OCCECE)",
        "url": "https://www.nyc.gov/site/childcare/index.page"
      },
      {
        "title": "NYC Mayor's Office of Community Mental Health (OCMH)",
        "url": "https://mentalhealth.cityofnewyork.us/"
      },
      {
        "title": "NYC Mayor's Office of Community Safety (OCS)",
        "url": "https://www.nyc.gov/communitysafety"
      },
      {
        "title": "NYC Mayor's Office of Criminal Justice (MOCJ)",
        "url": "https://criminaljustice.cityofnewyork.us/"
      },
      {
        "title": "NYC Mayor's Office of Equity & Racial Justice (MOERJ)",
        "url": "https://www.nyc.gov/site/equity/index.page"
      },
      {
        "title": "NYC Mayor's Office of Food Policy (OFP)",
        "url": "https://www.nyc.gov/site/foodpolicy/index.page"
      },
      {
        "title": "NYC Mayor's Office of Immigrant Affairs (MOIA)",
        "url": "https://www.nyc.gov/site/immigrants/index.page"
      },
      {
        "title": "NYC Mayor's Office of Urban Agriculture (MOUA)",
        "url": "https://www.nyc.gov/site/agriculture/index.page"
      },
      {
        "title": "NYC Mayor's Office to End Domestic and Gender-Based Violence (ENDGBV)",
        "url": "https://www.nyc.gov/content/endgbv/pages/"
      },
      {
        "title": "NYC Mayor's Office to Prevent Gun Violence (OPGV)",
        "url": "https://www.nyc.gov/site/peacenyc/index.page"
      },
      {
        "title": "NYC Mayor's Office to Protect Tenants (MOPT)",
        "url": "https://www.nyc.gov/content/tenantprotection/pages/"
      },
      {
        "title": "NYC Mental Health & Substance Use Services",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/mental-health.page"
      },
      {
        "title": "NYC Mental Health Services: Clubhouses",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/clubhouses.page"
      },
      {
        "title": "NYC Mental Health Services: Single Point of Access (SPOA)",
        "url": "https://www.nyc.gov/site/doh/providers/resources/mental-illness-single-point-of-access.page"
      },
      {
        "title": "NYC Office of Chief Medical Examiner (OCME)",
        "url": "https://www.nyc.gov/site/ocme/index.page"
      },
      {
        "title": "NYC Office of Community Outreach Virtual Training Scheduling System",
        "url": "https://outlook.office365.com/book/NYCDSSOfficeofCommunityOutreachTrainingSchedulingSystem@nychra.onmicrosoft.com/"
      },
      {
        "title": "NYC Peer Services",
        "url": "https://www.nyc.gov/site/doh/providers/resources/peers-services.page"
      },
      {
        "title": "NYC Public Schools (NYCPS)",
        "url": "https://www.schools.nyc.gov/"
      },
      {
        "title": "NYC Rental Assistance",
        "url": "https://www.nyc.gov/site/hra/help/rental-assistance.page"
      },
      {
        "title": "NYC Serious Mental Illness Services",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/serious-mental-illness.page"
      },
      {
        "title": "NYC Service Animals Resources",
        "url": "https://www.nyc.gov/site/mopd/resources/service-animals.page"
      },
      {
        "title": "NYC SNAP Information",
        "url": "https://www.nyc.gov/site/hra/help/snap-benefits-food-program.page"
      },
      {
        "title": "NYC Supportive Housing Services",
        "url": "https://www.nyc.gov/site/hra/help/supportive-housing.page"
      },
      {
        "title": "NYC Supportive Transition & Recovery Team (NYC START)",
        "url": "https://www.nyc.gov/site/doh/health/health-topics/crisis-emergency-services-nyc-start.page"
      },
      {
        "title": "NYC Surrogate's Court",
        "url": "https://www.nycourts.gov/new-york-city-surrogates-court"
      },
      {
        "title": "NYC Wellness, Comprehensive Assessment, Rehabilitation and Employment (WeCARE)",
        "url": "https://www.nyc.gov/site/hra/help/we-care.page"
      },
      {
        "title": "NYC Young Men's Initiative (YMI)",
        "url": "https://www.nyc.gov/site/ymi/index.page"
      }
    ]
  },
  {
    "id": "nys",
    "label": "New York State",
    "blurb": "State agencies, benefits and lookups.",
    "links": [
      {
        "title": "NYS Authorization for Release of Health Information Pursuant to HIPAA",
        "url": "https://www.health.ny.gov/forms/doh-5173.pdf"
      },
      {
        "title": "NYS Department of Corrections & Community Supervision (DOCCS)",
        "url": "https://doccs.ny.gov/"
      },
      {
        "title": "NYS DOCCS Incarcerated Lookup",
        "url": "https://nysdoccslookup.doccs.ny.gov/"
      },
      {
        "title": "NYS Department of Health (DOH)",
        "url": "https://www.health.ny.gov/"
      },
      {
        "title": "NYS Department of Motor Vehicles (DMV)",
        "url": "https://dmv.ny.gov/"
      },
      {
        "title": "NYS Division of Human Rights (DHR)",
        "url": "https://dhr.ny.gov/"
      },
      {
        "title": "NYS Homes & Community Renewal (HCR)",
        "url": "https://hcr.ny.gov/"
      },
      {
        "title": "NYS of Health",
        "url": "https://nystateofhealth.ny.gov/"
      },
      {
        "title": "NYS Mandated Reporter Resource Center",
        "url": "https://www.nysmandatedreporter.org/MandatedReporters.aspx"
      },
      {
        "title": "NYS myBenefits",
        "url": "https://mybenefits.ny.gov/mybenefits/begin"
      },
      {
        "title": "NYS Office for People With Developmental Disabilities (OPWDD)",
        "url": "https://opwdd.ny.gov/"
      },
      {
        "title": "NYS Office of Addiction Services & Supports (OASAS)",
        "url": "https://oasas.ny.gov/"
      },
      {
        "title": "NYS Office of Mental Health (OMH)",
        "url": "https://omh.ny.gov/"
      },
      {
        "title": "NYS Office of Temporary & Disability Assistance (OTDA)",
        "url": "https://otda.ny.gov/"
      },
      {
        "title": "NYS Unified Court System",
        "url": "https://iapps.courts.state.ny.us/ecourts/CriminalSearch?0"
      }
    ]
  },
  {
    "id": "us",
    "label": "United States",
    "blurb": "Federal agencies and HUD resources.",
    "links": [
      {
        "title": "US Department of Agriculture",
        "url": "https://www.usda.gov/"
      },
      {
        "title": "US Department of Health & Human Services",
        "url": "https://www.hhs.gov/"
      },
      {
        "title": "US Department of Housing & Urban Development (HUD)",
        "url": "https://www.hud.gov/"
      },
      {
        "title": "US HUD Exchange",
        "url": "https://www.hudexchange.info/"
      },
      {
        "title": "US HMIS: Homeless Management Information System",
        "url": "https://www.hudexchange.info/programs/hmis/"
      },
      {
        "title": "US Social Security Administration (SSA)",
        "url": "https://www.ssa.gov/"
      },
      {
        "title": "US Substance Abuse & Mental Health Services Administration (SAMHSA)",
        "url": "https://www.samhsa.gov/"
      },
      {
        "title": "US Department of Veterans Affairs (VA)",
        "url": "https://www.va.gov/"
      },
      {
        "title": "US Veterans Health Administration (VHA)",
        "url": "https://department.va.gov/vha/"
      }
    ]
  }
];
