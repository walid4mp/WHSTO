/**
 * بيانات جغرافية ثابتة للأسئلة المولَّدة: دول ذات عاصمة واحدة متفق عليها فقط
 * (استُبعدت الدول ذات العواصم المتعددة أو المتنازع عليها أو التي تتغير قريباً، والدول التي يطابق اسمها اسم عاصمتها).
 * frArt: أداة التعريف الفرنسية لتركيب «de la France / du Maroc / de l'Algérie / des États-Unis».
 * cont: القارة (فارغة للدول العابرة للقارات فلا يُسأل عن قارتها). tier: 1 سهل، 2 متوسط، 3 صعب.
 */
export type Cont = "AF" | "AS" | "EU" | "NA" | "SA" | "OC";
export interface Country { k: string; ar: string; en: string; fr: string; frArt: "le" | "la" | "l'" | "les" | ""; cap: [ar: string, en: string, fr: string]; cont: Cont | null; tier: 1 | 2 | 3; cur?: [ar: string, en: string, fr: string] }

export const CONTINENTS: Record<Cont, [string, string, string]> = {
  AF: ["أفريقيا", "Africa", "Afrique"], AS: ["آسيا", "Asia", "Asie"], EU: ["أوروبا", "Europe", "Europe"],
  NA: ["أمريكا الشمالية", "North America", "Amérique du Nord"], SA: ["أمريكا الجنوبية", "South America", "Amérique du Sud"], OC: ["أوقيانوسيا", "Oceania", "Océanie"],
};

const EURO: [string, string, string] = ["اليورو", "Euro", "Euro"];
const c = (k: string, ar: string, en: string, fr: string, frArt: Country["frArt"], cap: Country["cap"], cont: Cont | null, tier: 1 | 2 | 3, cur?: Country["cur"]): Country => ({ k, ar, en, fr, frArt, cap, cont, tier, cur });

export const COUNTRIES: Country[] = [
  // أفريقيا
  c("dz", "الجزائر", "Algeria", "Algérie", "l'", ["الجزائر العاصمة", "Algiers", "Alger"], "AF", 1, ["الدينار الجزائري", "Algerian dinar", "Dinar algérien"]),
  c("ma", "المغرب", "Morocco", "Maroc", "le", ["الرباط", "Rabat", "Rabat"], "AF", 1, ["الدرهم المغربي", "Moroccan dirham", "Dirham marocain"]),
  c("tn", "تونس", "Tunisia", "Tunisie", "la", ["تونس العاصمة", "Tunis", "Tunis"], "AF", 1, ["الدينار التونسي", "Tunisian dinar", "Dinar tunisien"]),
  c("ly", "ليبيا", "Libya", "Libye", "la", ["طرابلس", "Tripoli", "Tripoli"], "AF", 1, ["الدينار الليبي", "Libyan dinar", "Dinar libyen"]),
  c("eg", "مصر", "Egypt", "Égypte", "l'", ["القاهرة", "Cairo", "Le Caire"], "AF", 1, ["الجنيه المصري", "Egyptian pound", "Livre égyptienne"]),
  c("sd", "السودان", "Sudan", "Soudan", "le", ["الخرطوم", "Khartoum", "Khartoum"], "AF", 2, ["الجنيه السوداني", "Sudanese pound", "Livre soudanaise"]),
  c("mr", "موريتانيا", "Mauritania", "Mauritanie", "la", ["نواكشوط", "Nouakchott", "Nouakchott"], "AF", 2, ["الأوقية", "Ouguiya", "Ouguiya"]),
  c("so", "الصومال", "Somalia", "Somalie", "la", ["مقديشو", "Mogadishu", "Mogadiscio"], "AF", 2),
  c("km", "جزر القمر", "Comoros", "Comores", "les", ["موروني", "Moroni", "Moroni"], "AF", 3),
  c("ng", "نيجيريا", "Nigeria", "Nigeria", "le", ["أبوجا", "Abuja", "Abuja"], "AF", 2, ["النايرا", "Naira", "Naira"]),
  c("ke", "كينيا", "Kenya", "Kenya", "le", ["نيروبي", "Nairobi", "Nairobi"], "AF", 1, ["الشلن الكيني", "Kenyan shilling", "Shilling kényan"]),
  c("et", "إثيوبيا", "Ethiopia", "Éthiopie", "l'", ["أديس أبابا", "Addis Ababa", "Addis-Abeba"], "AF", 2, ["البير", "Birr", "Birr"]),
  c("gh", "غانا", "Ghana", "Ghana", "le", ["أكرا", "Accra", "Accra"], "AF", 2, ["السيدي", "Cedi", "Cedi"]),
  c("sn", "السنغال", "Senegal", "Sénégal", "le", ["داكار", "Dakar", "Dakar"], "AF", 2),
  c("ml", "مالي", "Mali", "Mali", "le", ["باماكو", "Bamako", "Bamako"], "AF", 2),
  c("ne", "النيجر", "Niger", "Niger", "le", ["نيامي", "Niamey", "Niamey"], "AF", 3),
  c("td", "تشاد", "Chad", "Tchad", "le", ["نجامينا", "N'Djamena", "N'Djaména"], "AF", 3),
  c("cm", "الكاميرون", "Cameroon", "Cameroun", "le", ["ياوندي", "Yaoundé", "Yaoundé"], "AF", 3),
  c("ao", "أنغولا", "Angola", "Angola", "l'", ["لواندا", "Luanda", "Luanda"], "AF", 3),
  c("zw", "زيمبابوي", "Zimbabwe", "Zimbabwe", "le", ["هراري", "Harare", "Harare"], "AF", 3),
  c("zm", "زامبيا", "Zambia", "Zambie", "la", ["لوساكا", "Lusaka", "Lusaka"], "AF", 3),
  c("ug", "أوغندا", "Uganda", "Ouganda", "l'", ["كمبالا", "Kampala", "Kampala"], "AF", 3),
  c("rw", "رواندا", "Rwanda", "Rwanda", "le", ["كيغالي", "Kigali", "Kigali"], "AF", 3),
  c("mg", "مدغشقر", "Madagascar", "Madagascar", "", ["أنتاناناريفو", "Antananarivo", "Antananarivo"], "AF", 3),
  c("mz", "موزمبيق", "Mozambique", "Mozambique", "le", ["مابوتو", "Maputo", "Maputo"], "AF", 3),
  c("cd", "جمهورية الكونغو الديمقراطية", "DR Congo", "RD Congo", "la", ["كينشاسا", "Kinshasa", "Kinshasa"], "AF", 2),
  c("ga", "الغابون", "Gabon", "Gabon", "le", ["ليبرفيل", "Libreville", "Libreville"], "AF", 3),
  c("bf", "بوركينا فاسو", "Burkina Faso", "Burkina Faso", "le", ["واغادوغو", "Ouagadougou", "Ouagadougou"], "AF", 3),
  c("gn", "غينيا", "Guinea", "Guinée", "la", ["كوناكري", "Conakry", "Conakry"], "AF", 3),
  c("er", "إريتريا", "Eritrea", "Érythrée", "l'", ["أسمرة", "Asmara", "Asmara"], "AF", 3),
  // آسيا
  c("sa", "السعودية", "Saudi Arabia", "Arabie saoudite", "l'", ["الرياض", "Riyadh", "Riyad"], "AS", 1, ["الريال السعودي", "Saudi riyal", "Riyal saoudien"]),
  c("ae", "الإمارات", "United Arab Emirates", "Émirats arabes unis", "les", ["أبوظبي", "Abu Dhabi", "Abou Dabi"], "AS", 1, ["الدرهم الإماراتي", "UAE dirham", "Dirham des Émirats"]),
  c("qa", "قطر", "Qatar", "Qatar", "le", ["الدوحة", "Doha", "Doha"], "AS", 1, ["الريال القطري", "Qatari riyal", "Riyal qatari"]),
  c("bh", "البحرين", "Bahrain", "Bahreïn", "", ["المنامة", "Manama", "Manama"], "AS", 2, ["الدينار البحريني", "Bahraini dinar", "Dinar bahreïni"]),
  c("om", "عُمان", "Oman", "Oman", "", ["مسقط", "Muscat", "Mascate"], "AS", 2, ["الريال العماني", "Omani rial", "Rial omanais"]),
  c("jo", "الأردن", "Jordan", "Jordanie", "la", ["عمّان", "Amman", "Amman"], "AS", 1, ["الدينار الأردني", "Jordanian dinar", "Dinar jordanien"]),
  c("lb", "لبنان", "Lebanon", "Liban", "le", ["بيروت", "Beirut", "Beyrouth"], "AS", 1, ["الليرة اللبنانية", "Lebanese pound", "Livre libanaise"]),
  c("sy", "سوريا", "Syria", "Syrie", "la", ["دمشق", "Damascus", "Damas"], "AS", 1, ["الليرة السورية", "Syrian pound", "Livre syrienne"]),
  c("iq", "العراق", "Iraq", "Irak", "l'", ["بغداد", "Baghdad", "Bagdad"], "AS", 1, ["الدينار العراقي", "Iraqi dinar", "Dinar irakien"]),
  c("ir", "إيران", "Iran", "Iran", "l'", ["طهران", "Tehran", "Téhéran"], "AS", 1, ["الريال الإيراني", "Iranian rial", "Rial iranien"]),
  c("tr", "تركيا", "Turkey", "Turquie", "la", ["أنقرة", "Ankara", "Ankara"], null, 1, ["الليرة التركية", "Turkish lira", "Livre turque"]),
  c("af", "أفغانستان", "Afghanistan", "Afghanistan", "l'", ["كابل", "Kabul", "Kaboul"], "AS", 2),
  c("pk", "باكستان", "Pakistan", "Pakistan", "le", ["إسلام آباد", "Islamabad", "Islamabad"], "AS", 2, ["الروبية الباكستانية", "Pakistani rupee", "Roupie pakistanaise"]),
  c("in", "الهند", "India", "Inde", "l'", ["نيودلهي", "New Delhi", "New Delhi"], "AS", 1, ["الروبية الهندية", "Indian rupee", "Roupie indienne"]),
  c("bd", "بنغلاديش", "Bangladesh", "Bangladesh", "le", ["دكا", "Dhaka", "Dacca"], "AS", 3, ["التاكا", "Taka", "Taka"]),
  c("cn", "الصين", "China", "Chine", "la", ["بكين", "Beijing", "Pékin"], "AS", 1, ["اليوان", "Yuan", "Yuan"]),
  c("jp", "اليابان", "Japan", "Japon", "le", ["طوكيو", "Tokyo", "Tokyo"], "AS", 1, ["الين", "Yen", "Yen"]),
  c("kr", "كوريا الجنوبية", "South Korea", "Corée du Sud", "la", ["سيول", "Seoul", "Séoul"], "AS", 1, ["الوون", "Won", "Won"]),
  c("kp", "كوريا الشمالية", "North Korea", "Corée du Nord", "la", ["بيونغ يانغ", "Pyongyang", "Pyongyang"], "AS", 2),
  c("my", "ماليزيا", "Malaysia", "Malaisie", "la", ["كوالالمبور", "Kuala Lumpur", "Kuala Lumpur"], "AS", 2, ["الرينغيت", "Ringgit", "Ringgit"]),
  c("th", "تايلاند", "Thailand", "Thaïlande", "la", ["بانكوك", "Bangkok", "Bangkok"], "AS", 1, ["البات", "Baht", "Baht"]),
  c("vn", "فيتنام", "Vietnam", "Viêt Nam", "le", ["هانوي", "Hanoi", "Hanoï"], "AS", 2, ["الدونغ", "Dong", "Dong"]),
  c("ph", "الفلبين", "Philippines", "Philippines", "les", ["مانيلا", "Manila", "Manille"], "AS", 2),
  c("kz", "كازاخستان", "Kazakhstan", "Kazakhstan", "le", ["أستانا", "Astana", "Astana"], null, 3),
  c("uz", "أوزبكستان", "Uzbekistan", "Ouzbékistan", "l'", ["طشقند", "Tashkent", "Tachkent"], "AS", 3),
  c("np", "نيبال", "Nepal", "Népal", "le", ["كاتماندو", "Kathmandu", "Katmandou"], "AS", 2),
  c("mn", "منغوليا", "Mongolia", "Mongolie", "la", ["أولان باتور", "Ulaanbaatar", "Oulan-Bator"], "AS", 3),
  c("kh", "كمبوديا", "Cambodia", "Cambodge", "le", ["بنوم بنه", "Phnom Penh", "Phnom Penh"], "AS", 3),
  // أوروبا
  c("fr", "فرنسا", "France", "France", "la", ["باريس", "Paris", "Paris"], "EU", 1, EURO),
  c("gb", "المملكة المتحدة", "United Kingdom", "Royaume-Uni", "le", ["لندن", "London", "Londres"], "EU", 1, ["الجنيه الإسترليني", "Pound sterling", "Livre sterling"]),
  c("de", "ألمانيا", "Germany", "Allemagne", "l'", ["برلين", "Berlin", "Berlin"], "EU", 1, EURO),
  c("it", "إيطاليا", "Italy", "Italie", "l'", ["روما", "Rome", "Rome"], "EU", 1, EURO),
  c("es", "إسبانيا", "Spain", "Espagne", "l'", ["مدريد", "Madrid", "Madrid"], "EU", 1, EURO),
  c("pt", "البرتغال", "Portugal", "Portugal", "le", ["لشبونة", "Lisbon", "Lisbonne"], "EU", 1, EURO),
  c("nl", "هولندا", "Netherlands", "Pays-Bas", "les", ["أمستردام", "Amsterdam", "Amsterdam"], "EU", 1, EURO),
  c("be", "بلجيكا", "Belgium", "Belgique", "la", ["بروكسل", "Brussels", "Bruxelles"], "EU", 1, EURO),
  c("ch", "سويسرا", "Switzerland", "Suisse", "la", ["برن", "Bern", "Berne"], "EU", 2, ["الفرنك السويسري", "Swiss franc", "Franc suisse"]),
  c("at", "النمسا", "Austria", "Autriche", "l'", ["فيينا", "Vienna", "Vienne"], "EU", 1, EURO),
  c("gr", "اليونان", "Greece", "Grèce", "la", ["أثينا", "Athens", "Athènes"], "EU", 1, EURO),
  c("se", "السويد", "Sweden", "Suède", "la", ["ستوكهولم", "Stockholm", "Stockholm"], "EU", 1, ["الكرونة السويدية", "Swedish krona", "Couronne suédoise"]),
  c("no", "النرويج", "Norway", "Norvège", "la", ["أوسلو", "Oslo", "Oslo"], "EU", 1, ["الكرونة النرويجية", "Norwegian krone", "Couronne norvégienne"]),
  c("dk", "الدنمارك", "Denmark", "Danemark", "le", ["كوبنهاغن", "Copenhagen", "Copenhague"], "EU", 2, ["الكرونة الدنماركية", "Danish krone", "Couronne danoise"]),
  c("fi", "فنلندا", "Finland", "Finlande", "la", ["هلسنكي", "Helsinki", "Helsinki"], "EU", 2, EURO),
  c("pl", "بولندا", "Poland", "Pologne", "la", ["وارسو", "Warsaw", "Varsovie"], "EU", 2, ["الزلوتي", "Złoty", "Złoty"]),
  c("cz", "التشيك", "Czechia", "Tchéquie", "la", ["براغ", "Prague", "Prague"], "EU", 2, ["الكورونا التشيكية", "Czech koruna", "Couronne tchèque"]),
  c("hu", "المجر", "Hungary", "Hongrie", "la", ["بودابست", "Budapest", "Budapest"], "EU", 2, ["الفورنت", "Forint", "Forint"]),
  c("ro", "رومانيا", "Romania", "Roumanie", "la", ["بوخارست", "Bucharest", "Bucarest"], "EU", 2),
  c("bg", "بلغاريا", "Bulgaria", "Bulgarie", "la", ["صوفيا", "Sofia", "Sofia"], "EU", 2),
  c("ie", "أيرلندا", "Ireland", "Irlande", "l'", ["دبلن", "Dublin", "Dublin"], "EU", 2, EURO),
  c("ua", "أوكرانيا", "Ukraine", "Ukraine", "l'", ["كييف", "Kyiv", "Kiev"], "EU", 2, ["الهريفنيا", "Hryvnia", "Hryvnia"]),
  c("ru", "روسيا", "Russia", "Russie", "la", ["موسكو", "Moscow", "Moscou"], null, 1, ["الروبل", "Ruble", "Rouble"]),
  c("rs", "صربيا", "Serbia", "Serbie", "la", ["بلغراد", "Belgrade", "Belgrade"], "EU", 3),
  c("hr", "كرواتيا", "Croatia", "Croatie", "la", ["زغرب", "Zagreb", "Zagreb"], "EU", 3),
  c("is", "آيسلندا", "Iceland", "Islande", "l'", ["ريكيافيك", "Reykjavík", "Reykjavik"], "EU", 3),
  c("al", "ألبانيا", "Albania", "Albanie", "l'", ["تيرانا", "Tirana", "Tirana"], "EU", 3),
  c("sk", "سلوفاكيا", "Slovakia", "Slovaquie", "la", ["براتيسلافا", "Bratislava", "Bratislava"], "EU", 3),
  c("si", "سلوفينيا", "Slovenia", "Slovénie", "la", ["ليوبليانا", "Ljubljana", "Ljubljana"], "EU", 3),
  c("ee", "إستونيا", "Estonia", "Estonie", "l'", ["تالين", "Tallinn", "Tallinn"], "EU", 3),
  c("lv", "لاتفيا", "Latvia", "Lettonie", "la", ["ريغا", "Riga", "Riga"], "EU", 3),
  c("lt", "ليتوانيا", "Lithuania", "Lituanie", "la", ["فيلنيوس", "Vilnius", "Vilnius"], "EU", 3),
  c("ba", "البوسنة والهرسك", "Bosnia and Herzegovina", "Bosnie-Herzégovine", "la", ["سراييفو", "Sarajevo", "Sarajevo"], "EU", 3),
  c("mt", "مالطا", "Malta", "Malte", "", ["فاليتا", "Valletta", "La Valette"], "EU", 3),
  // أمريكا الشمالية والوسطى والكاريبي
  c("us", "الولايات المتحدة", "United States", "États-Unis", "les", ["واشنطن", "Washington, D.C.", "Washington"], "NA", 1, ["الدولار الأمريكي", "US dollar", "Dollar américain"]),
  c("ca", "كندا", "Canada", "Canada", "le", ["أوتاوا", "Ottawa", "Ottawa"], "NA", 1, ["الدولار الكندي", "Canadian dollar", "Dollar canadien"]),
  c("mx", "المكسيك", "Mexico", "Mexique", "le", ["مكسيكو سيتي", "Mexico City", "Mexico"], "NA", 1, ["البيزو المكسيكي", "Mexican peso", "Peso mexicain"]),
  c("cu", "كوبا", "Cuba", "Cuba", "", ["هافانا", "Havana", "La Havane"], "NA", 2),
  c("jm", "جامايكا", "Jamaica", "Jamaïque", "la", ["كينغستون", "Kingston", "Kingston"], "NA", 3),
  c("hn", "هندوراس", "Honduras", "Honduras", "le", ["تيغوسيغالبا", "Tegucigalpa", "Tegucigalpa"], "NA", 3),
  c("ni", "نيكاراغوا", "Nicaragua", "Nicaragua", "le", ["ماناغوا", "Managua", "Managua"], "NA", 3),
  c("cr", "كوستاريكا", "Costa Rica", "Costa Rica", "le", ["سان خوسيه", "San José", "San José"], "NA", 3),
  c("ht", "هايتي", "Haiti", "Haïti", "", ["بورت أو برنس", "Port-au-Prince", "Port-au-Prince"], "NA", 3),
  c("do", "جمهورية الدومينيكان", "Dominican Republic", "République dominicaine", "la", ["سانتو دومينغو", "Santo Domingo", "Saint-Domingue"], "NA", 3),
  // أمريكا الجنوبية
  c("br", "البرازيل", "Brazil", "Brésil", "le", ["برازيليا", "Brasília", "Brasilia"], "SA", 1, ["الريال البرازيلي", "Brazilian real", "Réal brésilien"]),
  c("ar", "الأرجنتين", "Argentina", "Argentine", "l'", ["بوينس آيرس", "Buenos Aires", "Buenos Aires"], "SA", 1, ["البيزو الأرجنتيني", "Argentine peso", "Peso argentin"]),
  c("cl", "تشيلي", "Chile", "Chili", "le", ["سانتياغو", "Santiago", "Santiago"], "SA", 2),
  c("pe", "بيرو", "Peru", "Pérou", "le", ["ليما", "Lima", "Lima"], "SA", 2),
  c("co", "كولومبيا", "Colombia", "Colombie", "la", ["بوغوتا", "Bogotá", "Bogota"], "SA", 2),
  c("ve", "فنزويلا", "Venezuela", "Venezuela", "le", ["كاراكاس", "Caracas", "Caracas"], "SA", 2),
  c("ec", "الإكوادور", "Ecuador", "Équateur", "l'", ["كيتو", "Quito", "Quito"], "SA", 3),
  c("uy", "الأوروغواي", "Uruguay", "Uruguay", "l'", ["مونتيفيديو", "Montevideo", "Montevideo"], "SA", 3),
  c("py", "الباراغواي", "Paraguay", "Paraguay", "le", ["أسونسيون", "Asunción", "Asuncion"], "SA", 3),
  // أوقيانوسيا
  c("au", "أستراليا", "Australia", "Australie", "l'", ["كانبرا", "Canberra", "Canberra"], "OC", 1, ["الدولار الأسترالي", "Australian dollar", "Dollar australien"]),
  c("nz", "نيوزيلندا", "New Zealand", "Nouvelle-Zélande", "la", ["ويلينغتون", "Wellington", "Wellington"], "OC", 2),
  c("fj", "فيجي", "Fiji", "Fidji", "les", ["سوفا", "Suva", "Suva"], "OC", 3),
  c("pg", "بابوا غينيا الجديدة", "Papua New Guinea", "Papouasie-Nouvelle-Guinée", "la", ["بورت مورسبي", "Port Moresby", "Port Moresby"], "OC", 3),
];

/** «de la France / du Maroc / de l'Algérie / des États-Unis / de Cuba» */
export function frDe(x: Country): string {
  switch (x.frArt) {
    case "la": return `de la ${x.fr}`;
    case "le": return `du ${x.fr}`;
    case "l'": return `de l'${x.fr}`;
    case "les": return `des ${x.fr}`;
    default: return /^[AEIOUÉÈÎHaeiouh]/.test(x.fr) ? `d'${x.fr}` : `de ${x.fr}`;
  }
}
/** الاسم الإنجليزي داخل جملة: «the United States / the Netherlands / France» */
const EN_THE = new Set(["us", "gb", "ae", "nl", "ph", "do", "km", "cd"]);
export const enIn = (x: Country) => (EN_THE.has(x.k) ? `the ${x.en}` : x.en);
export const EnIn = (x: Country) => (EN_THE.has(x.k) ? `The ${x.en}` : x.en);

/** «la France / le Maroc / l'Algérie / les États-Unis / Cuba» */
export const frWith = (x: Country) => (x.frArt === "l'" ? `l'${x.fr}` : x.frArt ? `${x.frArt} ${x.fr}` : x.fr);
