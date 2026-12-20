// Race Yah challenge library.
// Each route is a list of waypoints [name, lon, lat, elevation m]. Named waypoints become checkpoints;
// unnamed ones shape the path between them. Waypoints follow the real roads, trails and courses,
// approximately: distances, climb and checkpoint positions are indicative and need verifying
// (and race names, logos and photos need a trademark check) before commercial use.
(function () {
  const W = (name, lon, lat, e) => [name, lon, lat, e || 0];
  const R = [
    // ---------- Running ----------
    { id: 'boston', name: 'Boston Marathon', group: 'run', country: 'USA', km: 42.2,
      tag: 'Hopkinton to Boylston Street, over the Newton hills and Heartbreak Hill.',
      wp: [W('Hopkinton', -71.5226, 42.2287, 150), W('', -71.49, 42.245, 100), W('Ashland', -71.463, 42.259, 60), W('Framingham', -71.417, 42.279, 50), W('Natick', -71.347, 42.283, 55), W('Wellesley', -71.292, 42.297, 45), W('', -71.24, 42.33, 40), W('Heartbreak Hill', -71.169, 42.336, 70), W('', -71.13, 42.34, 40), W('Kenmore Square', -71.095, 42.349, 10), W('Boylston Street', -71.078, 42.350, 5)] },
    { id: 'london', name: 'London Marathon', group: 'run', country: 'UK', km: 42.2,
      tag: 'Blackheath to The Mall, past the Cutty Sark, over Tower Bridge and round Canary Wharf.',
      wp: [W('Blackheath', 0.004, 51.47, 40), W('', 0.03, 51.485, 20), W('Woolwich', 0.069, 51.49, 10), W('Cutty Sark', -0.0097, 51.4828, 5), W('', -0.05, 51.499, 5), W('Tower Bridge', -0.0754, 51.5055, 5), W('', -0.055, 51.509, 5), W('Canary Wharf', -0.019, 51.505, 5), W('', -0.04, 51.51, 5), W('Tower of London', -0.076, 51.508, 5), W('Embankment', -0.122, 51.507, 5), W('The Mall', -0.141, 51.503, 10)] },
    { id: 'nyc', name: 'New York City Marathon', group: 'run', country: 'USA', km: 42.2,
      tag: 'All five boroughs, from the Verrazzano Bridge to Central Park.',
      wp: [W('Verrazzano Bridge', -74.059, 40.606, 10), W('', -74.03, 40.63, 10), W('Brooklyn', -73.98, 40.68, 10), W('Williamsburg', -73.957, 40.714, 10), W('Queens', -73.953, 40.741, 5), W('Queensboro Bridge', -73.955, 40.757, 30), W('First Avenue', -73.95, 40.78, 10), W('The Bronx', -73.927, 40.807, 10), W('Fifth Avenue', -73.94, 40.80, 20), W('Central Park', -73.977, 40.772, 30)] },
    { id: 'berlin', name: 'Berlin Marathon', group: 'run', country: 'Germany', km: 42.2,
      tag: 'The flat, fast world-record course, finishing through the Brandenburg Gate.',
      wp: [W('Tiergarten', 13.36, 52.515, 35), W('Moabit', 13.34, 52.525, 35), W('Alexanderplatz', 13.41, 52.52, 35), W('Kreuzberg', 13.41, 52.497, 40), W('Schöneberg', 13.344, 52.485, 45), W('Friedenau', 13.33, 52.47, 50), W('', 13.29, 52.475, 50), W('Kurfürstendamm', 13.30, 52.503, 40), W('Potsdamer Platz', 13.376, 52.509, 35), W('Brandenburg Gate', 13.377, 52.516, 35)] },
    { id: 'chicago', name: 'Chicago Marathon', group: 'run', country: 'USA', km: 42.2,
      tag: 'A loop of 29 neighbourhoods from Grant Park and back.',
      wp: [W('Grant Park', -87.62, 41.875, 180), W('River North', -87.63, 41.89, 180), W('Lincoln Park', -87.637, 41.92, 180), W('Wrigleyville', -87.64, 41.947, 185), W('', -87.633, 41.91, 180), W('West Loop', -87.65, 41.88, 182), W('Pilsen', -87.66, 41.857, 182), W('Chinatown', -87.632, 41.852, 181), W('Bronzeville', -87.617, 41.835, 182), W('Grant Park finish', -87.62, 41.872, 180)] },
    { id: 'tokyo', name: 'Tokyo Marathon', group: 'run', country: 'Japan', km: 42.2,
      tag: 'Shinjuku to Tokyo Station, past Asakusa, Ginza and Shinagawa.',
      wp: [W('Shinjuku', 139.692, 35.689, 40), W('Iidabashi', 139.745, 35.702, 10), W('Asakusa', 139.796, 35.711, 5), W('', 139.78, 35.69, 5), W('Ginza', 139.765, 35.672, 5), W('Shinagawa', 139.74, 35.628, 5), W('', 139.755, 35.655, 5), W('Tokyo Station', 139.767, 35.681, 5)] },
    { id: 'twooceans', name: 'Two Oceans Ultra', group: 'run', country: 'South Africa', km: 56,
      tag: 'Round the Cape Peninsula: Muizenberg, Chapman\u2019s Peak and Constantia Nek.',
      wp: [W('Newlands', 18.46, -33.97, 30), W('', 18.465, -34.04, 20), W('Muizenberg', 18.47, -34.105, 10), W('Fish Hoek', 18.43, -34.137, 10), W('Noordhoek', 18.37, -34.10, 20), W('Chapman\u2019s Peak', 18.36, -34.08, 160), W('Hout Bay', 18.35, -34.04, 10), W('Constantia Nek', 18.40, -34.015, 215), W('UCT', 18.461, -33.957, 80)] },
    { id: 'mds', name: 'Marathon des Sables', group: 'run', country: 'Morocco', km: 250,
      tag: 'Six days across the Sahara: dunes, dry lakes and rocky jebels.',
      wp: [W('Merzouga', -4.013, 31.08, 700), W('Erg Chebbi', -3.98, 31.15, 750), W('', -4.2, 31.0, 720), W('Taouz', -4.0, 30.9, 700), W('', -4.25, 30.82, 760), W('Ouzina', -4.48, 30.80, 780), W('', -4.6, 30.95, 850), W('Jebel crossing', -4.55, 31.1, 950), W('', -4.3, 31.2, 800), W('Finish bivouac', -4.05, 31.12, 720)] },
    { id: 'utmb', name: 'Ultra-Trail du Mont-Blanc', group: 'run', country: 'France, Italy, Switzerland', km: 170,
      tag: 'One lap of Mont Blanc through three countries, over ten big cols.',
      wp: [W('Chamonix', 6.869, 45.924, 1035), W('Les Houches', 6.80, 45.89, 1010), W('Saint-Gervais', 6.71, 45.89, 810), W('Les Contamines', 6.727, 45.82, 1150), W('Col du Bonhomme', 6.71, 45.73, 2329), W('Les Chapieux', 6.736, 45.69, 1550), W('Col de la Seigne', 6.808, 45.751, 2516), W('Courmayeur', 6.97, 45.79, 1190), W('Grand Col Ferret', 7.11, 45.88, 2537), W('La Fouly', 7.09, 45.93, 1600), W('Champex-Lac', 7.117, 46.03, 1470), W('Trient', 6.99, 46.055, 1300), W('Vallorcine', 6.93, 46.03, 1260), W('La Flégère', 6.89, 45.96, 1877), W('Chamonix finish', 6.869, 45.924, 1035)] },

    // ---------- Walks and hikes ----------
    { id: 'inca', name: 'Inca Trail to Machu Picchu', group: 'hike', country: 'Peru', km: 43,
      tag: 'Cloud forest, Inca ruins and Dead Woman\u2019s Pass to the Sun Gate.',
      wp: [W('Km 82', -72.40, -13.19, 2720), W('Wayllabamba', -72.43, -13.25, 3000), W('Dead Woman\u2019s Pass', -72.49, -13.24, 4215), W('Runkurakay', -72.50, -13.22, 3760), W('Phuyupatamarca', -72.52, -13.20, 3680), W('Wiñay Wayna', -72.53, -13.19, 2650), W('Sun Gate', -72.538, -13.168, 2720), W('Machu Picchu', -72.545, -13.163, 2430)] },
    { id: 'otter', name: 'Otter Trail', group: 'hike', country: 'South Africa', km: 45,
      tag: 'Five days along the Tsitsikamma coast, with river crossings at low tide.',
      wp: [W('Storms River Mouth', 23.897, -34.022, 10), W('Ngubu Hut', 23.85, -34.01, 60), W('Scott Hut', 23.74, -33.99, 20), W('Oakhurst Hut', 23.67, -33.985, 30), W('Bloukrans River', 23.64, -33.982, 5), W('André Hut', 23.59, -33.98, 30), W('Nature\u2019s Valley', 23.555, -33.98, 10)] },
    { id: 'machame', name: 'Kilimanjaro: Machame Route', group: 'hike', country: 'Tanzania', km: 62,
      tag: 'The \u201cwhiskey route\u201d over the Shira plateau and the Barranco Wall to Uhuru Peak.',
      wp: [W('Machame Gate', 37.24, -3.17, 1640), W('Machame Camp', 37.27, -3.12, 2835), W('Shira Camp', 37.24, -3.08, 3845), W('Lava Tower', 37.31, -3.08, 4630), W('Barranco Camp', 37.34, -3.09, 3976), W('Karanga Camp', 37.38, -3.10, 4035), W('Barafu Camp', 37.388, -3.095, 4673), W('Uhuru Peak', 37.3533, -3.0758, 5895), W('', 37.37, -3.15, 3100), W('Mweka Gate', 37.36, -3.23, 1640)] },
    { id: 'ebc', name: 'Everest Base Camp Trek', group: 'hike', country: 'Nepal', km: 130,
      tag: 'Lukla to Base Camp and Kala Patthar through the Khumbu, and back down.',
      wp: [W('Lukla', 86.729, 27.687, 2860), W('', 86.713, 27.744, 2610), W('Namche Bazaar', 86.714, 27.805, 3440), W('Tengboche', 86.764, 27.836, 3867), W('Dingboche', 86.831, 27.892, 4410), W('Lobuche', 86.810, 27.947, 4940), W('Gorak Shep', 86.829, 27.980, 5164), W('Base Camp', 86.857, 28.003, 5364), W('Kala Patthar', 86.815, 27.995, 5545), W('Pheriche', 86.82, 27.895, 4371), W('', 86.764, 27.836, 3867), W('Namche return', 86.714, 27.805, 3440), W('Lukla finish', 86.729, 27.687, 2860)] },
    { id: 'whw', name: 'West Highland Way', group: 'hike', country: 'Scotland', km: 154,
      tag: 'Milngavie to Fort William past Loch Lomond, Rannoch Moor and Glen Coe.',
      wp: [W('Milngavie', -4.317, 55.94, 60), W('Drymen', -4.45, 56.07, 60), W('Rowardennan', -4.64, 56.16, 30), W('Inversnaid', -4.67, 56.24, 20), W('Inverarnan', -4.72, 56.33, 20), W('Tyndrum', -4.71, 56.435, 250), W('Bridge of Orchy', -4.77, 56.515, 180), W('Kingshouse', -4.84, 56.635, 250), W('Devil\u2019s Staircase', -4.92, 56.665, 550), W('Kinlochleven', -4.96, 56.715, 10), W('Fort William', -5.11, 56.82, 10)] },
    { id: 'tmb', name: 'Tour du Mont Blanc', group: 'hike', country: 'France, Italy, Switzerland', km: 170,
      tag: 'The classic hut-to-hut circuit of Mont Blanc, usually over 10 to 11 days.',
      wp: [W('Les Houches', 6.80, 45.89, 1010), W('Les Contamines', 6.727, 45.82, 1150), W('Col du Bonhomme', 6.71, 45.73, 2329), W('Les Chapieux', 6.736, 45.69, 1550), W('Col de la Seigne', 6.808, 45.751, 2516), W('Courmayeur', 6.97, 45.79, 1190), W('Grand Col Ferret', 7.11, 45.88, 2537), W('Champex-Lac', 7.117, 46.03, 1470), W('Trient', 6.99, 46.055, 1300), W('Lac Blanc', 6.888, 45.98, 2352), W('Les Houches finish', 6.80, 45.89, 1010)] },
    { id: 'annapurna', name: 'Annapurna Circuit', group: 'hike', country: 'Nepal', km: 200,
      tag: 'Round the Annapurna massif and over the Thorong La at 5,416 m.',
      wp: [W('Besisahar', 84.38, 28.23, 760), W('', 84.37, 28.40, 1300), W('Chame', 84.24, 28.55, 2670), W('Manang', 84.02, 28.67, 3540), W('Thorong Phedi', 83.98, 28.77, 4450), W('Thorong La', 83.93, 28.795, 5416), W('Muktinath', 83.87, 28.817, 3710), W('Jomsom', 83.73, 28.78, 2720), W('Tatopani', 83.65, 28.49, 1190), W('Ghorepani', 83.70, 28.40, 2874), W('Nayapul', 83.78, 28.29, 1070)] },
    { id: 'camino', name: 'Camino de Santiago', group: 'hike', country: 'France, Spain', km: 780,
      tag: 'The French Way: over the Pyrenees and across northern Spain to Santiago.',
      wp: [W('Saint-Jean-Pied-de-Port', -1.236, 43.163, 170), W('Roncesvalles', -1.32, 43.01, 950), W('Pamplona', -1.645, 42.81, 450), W('Logroño', -2.44, 42.465, 380), W('Burgos', -3.70, 42.34, 860), W('', -4.53, 42.33, 800), W('León', -5.57, 42.60, 840), W('Astorga', -6.06, 42.457, 870), W('O Cebreiro', -7.04, 42.708, 1300), W('Sarria', -7.41, 42.78, 450), W('Santiago de Compostela', -8.545, 42.88, 260)] },
    { id: 'appalachian', name: 'Appalachian Trail', group: 'hike', country: 'USA', km: 3540,
      tag: 'Georgia to Maine along the ridges of the Appalachian Mountains.',
      wp: [W('Springer Mountain', -84.19, 34.627, 1150), W('Clingmans Dome', -83.498, 35.563, 2025), W('Damascus', -81.79, 36.635, 590), W('', -80.0, 37.3, 900), W('Shenandoah', -78.35, 38.53, 900), W('Harpers Ferry', -77.74, 39.325, 150), W('', -76.5, 40.4, 400), W('Delaware Water Gap', -75.14, 40.97, 100), W('', -74.0, 41.6, 400), W('Mount Greylock', -73.17, 42.637, 1064), W('', -72.4, 43.6, 700), W('Mount Washington', -71.30, 44.27, 1917), W('', -70.3, 45.0, 600), W('Katahdin', -68.92, 45.904, 1606)] },
    { id: 'pct', name: 'Pacific Crest Trail', group: 'hike', country: 'USA', km: 4265,
      tag: 'Mexico to Canada through the deserts, the High Sierra and the Cascades.',
      wp: [W('Campo', -116.47, 32.59, 800), W('Idyllwild', -116.71, 33.74, 1650), W('', -117.6, 34.4, 1500), W('Kennedy Meadows', -118.0, 35.98, 1830), W('Forester Pass', -118.37, 36.69, 4009), W('Tuolumne Meadows', -119.36, 37.87, 2620), W('Lake Tahoe', -120.04, 39.10, 1900), W('', -121.4, 40.4, 1700), W('Mount Shasta', -122.31, 41.31, 1100), W('Crater Lake', -122.11, 42.94, 2000), W('Mount Hood', -121.71, 45.33, 1800), W('Cascade Locks', -121.89, 45.67, 50), W('Snoqualmie Pass', -121.41, 47.42, 920), W('Manning Park', -120.78, 49.06, 1200)] },

    // ---------- Cycling ----------
    { id: 'cctour', name: 'Cape Town Cycle Tour', group: 'cycle', country: 'South Africa', km: 109,
      tag: 'Round the Peninsula: Smitswinkel, Chapman\u2019s Peak and Suikerbossie.',
      wp: [W('Cape Town', 18.43, -33.92, 10), W('', 18.47, -34.0, 60), W('Muizenberg', 18.47, -34.105, 10), W('Simon\u2019s Town', 18.435, -34.19, 10), W('Smitswinkel Bay', 18.47, -34.26, 100), W('Scarborough', 18.375, -34.20, 20), W('Noordhoek', 18.37, -34.10, 20), W('Chapman\u2019s Peak', 18.36, -34.08, 160), W('Hout Bay', 18.35, -34.04, 10), W('Suikerbossie', 18.36, -34.01, 200), W('Camps Bay', 18.38, -33.95, 20), W('Green Point', 18.41, -33.905, 10)] },
    { id: 'strade', name: 'Strade Bianche', group: 'cycle', country: 'Italy', km: 215,
      tag: 'The white gravel roads of Tuscany, finishing in Siena\u2019s Piazza del Campo.',
      wp: [W('Siena', 11.33, 43.318, 320), W('Monteroni d\u2019Arbia', 11.42, 43.23, 160), W('Buonconvento', 11.48, 43.13, 150), W('Montalcino', 11.49, 43.06, 560), W('', 11.55, 43.15, 250), W('Asciano', 11.56, 43.23, 200), W('Monte Sante Marie', 11.62, 43.20, 400), W('', 11.45, 43.30, 300), W('Piazza del Campo', 11.3317, 43.3184, 320)] },
    { id: 'lombardia', name: 'Il Lombardia', group: 'cycle', country: 'Italy', km: 250,
      tag: 'The race of the falling leaves, over the Ghisallo and Sormano to Como.',
      wp: [W('Bergamo', 9.67, 45.70, 250), W('', 9.45, 45.80, 500), W('Madonna del Ghisallo', 9.27, 45.92, 754), W('Colma di Sormano', 9.25, 45.88, 1124), W('', 9.15, 45.83, 400), W('San Fermo della Battaglia', 9.04, 45.80, 390), W('Como', 9.085, 45.81, 200)] },
    { id: 'roubaix', name: 'Paris\u2013Roubaix', group: 'cycle', country: 'France', km: 260,
      tag: 'The Hell of the North: cobbled sectors from Compiègne to the Roubaix velodrome.',
      wp: [W('Compiègne', 2.83, 49.42, 40), W('', 3.1, 49.8, 90), W('Troisvilles', 3.46, 50.10, 150), W('Arenberg Forest', 3.42, 50.40, 30), W('Mons-en-Pévèle', 3.10, 50.48, 100), W('Carrefour de l\u2019Arbre', 3.24, 50.56, 40), W('Roubaix Velodrome', 3.17, 50.68, 30)] },
    { id: 'flanders', name: 'Tour of Flanders', group: 'cycle', country: 'Belgium', km: 270,
      tag: 'From Bruges into the Flemish Ardennes: the Oude Kwaremont, Koppenberg and Paterberg.',
      wp: [W('Bruges', 3.225, 51.21, 5), W('', 3.26, 50.95, 20), W('Kortrijk', 3.26, 50.83, 20), W('Oudenaarde', 3.60, 50.845, 15), W('Koppenberg', 3.60, 50.82, 77), W('Oude Kwaremont', 3.66, 50.785, 110), W('Paterberg', 3.65, 50.78, 80), W('Oudenaarde finish', 3.60, 50.845, 15)] },
    { id: 'msr', name: 'Milan\u2013San Remo', group: 'cycle', country: 'Italy', km: 290,
      tag: 'La Primavera: over the Turchino to the Riviera, then the Cipressa and the Poggio.',
      wp: [W('Milan', 9.19, 45.46, 120), W('Pavia', 9.16, 45.18, 77), W('Ovada', 8.64, 44.64, 186), W('Passo del Turchino', 8.71, 44.49, 532), W('Genoa', 8.75, 44.43, 5), W('Savona', 8.48, 44.31, 5), W('Alassio', 8.17, 44.01, 5), W('Cipressa', 7.95, 43.85, 234), W('Poggio', 7.82, 43.83, 160), W('Sanremo', 7.78, 43.817, 10)] },
    { id: 'capeepic', name: 'Cape Epic', group: 'cycle', country: 'South Africa', km: 700, sport: 'mtb',
      tag: 'Eight days of mountain biking through the Western Cape winelands and mountains.',
      wp: [W('Tulbagh', 19.14, -33.29, 170), W('Wellington', 19.01, -33.64, 100), W('Stellenbosch', 18.86, -33.93, 120), W('Elgin', 19.03, -34.15, 300), W('Greyton', 19.61, -34.05, 250), W('', 19.2, -34.1, 400), W('Lourensford', 18.88, -34.06, 100)] },
    { id: 'vuelta', name: 'Vuelta a España', group: 'cycle', country: 'Spain', km: 3300,
      tag: 'Three weeks round Spain, with summit finishes like the Angliru.',
      wp: [W('Barcelona', 2.17, 41.39, 10), W('Andorra', 1.52, 42.51, 1000), W('Zaragoza', -0.88, 41.65, 200), W('Valencia', -0.38, 39.47, 10), W('Sierra Nevada', -3.39, 37.09, 2500), W('Seville', -5.98, 37.39, 10), W('Salamanca', -5.66, 40.97, 800), W('Lagos de Covadonga', -4.98, 43.27, 1110), W('Angliru', -5.94, 43.22, 1570), W('Madrid', -3.70, 40.42, 650)] },
    { id: 'giro', name: 'Giro d\u2019Italia', group: 'cycle', country: 'Italy', km: 3400,
      tag: 'Three weeks the length of Italy, into the Dolomites and over the Stelvio.',
      wp: [W('Turin', 7.69, 45.07, 240), W('Genoa', 8.93, 44.41, 10), W('Florence', 11.25, 43.77, 50), W('Naples', 14.27, 40.85, 20), W('Gran Sasso', 13.56, 42.44, 2130), W('Rimini', 12.57, 44.06, 5), W('Passo Giau', 12.06, 46.48, 2236), W('Stelvio Pass', 10.45, 46.53, 2757), W('Milan', 9.19, 45.46, 120)] },
    { id: 'tdf', name: 'Tour de France', group: 'cycle', country: 'France', km: 3500,
      tag: 'Three weeks round France: Brittany, the Pyrenees, Ventoux, the Alps and Paris.',
      wp: [W('Lille', 3.06, 50.63, 20), W('Caen', -0.37, 49.18, 20), W('Rennes', -1.68, 48.11, 40), W('Bordeaux', -0.58, 44.84, 10), W('Col du Tourmalet', 0.145, 42.91, 2115), W('Toulouse', 1.44, 43.60, 150), W('Mont Ventoux', 5.28, 44.17, 1910), W('Alpe d\u2019Huez', 6.07, 45.09, 1850), W('Col du Galibier', 6.41, 45.06, 2642), W('Champs-Élysées', 2.30, 48.87, 35)] },

    // ---------- Iconic journeys ----------
    { id: 'channel', name: 'English Channel Crossing', group: 'journey', country: 'UK, France', km: 34, kind: 'ocean',
      tag: 'Shakespeare Beach in Dover to Cap Gris-Nez, across the world\u2019s busiest shipping lane.',
      wp: [W('Shakespeare Beach', 1.30, 51.11, 0), W('', 1.40, 51.04, -50), W('Mid-Channel', 1.46, 50.98, -60), W('', 1.53, 50.92, -40), W('Cap Gris-Nez', 1.585, 50.87, 0)] },
    { id: 'manhattan', name: 'Around Manhattan', group: 'journey', country: 'USA', km: 51,
      tag: 'One lap of the island along the East, Harlem and Hudson rivers.',
      wp: [W('The Battery', -74.017, 40.70, 5), W('Brooklyn Bridge', -73.997, 40.706, 5), W('Williamsburg Bridge', -73.97, 40.713, 5), W('United Nations', -73.968, 40.749, 5), W('Harlem River', -73.93, 40.80, 5), W('Inwood', -73.925, 40.876, 10), W('George Washington Bridge', -73.953, 40.852, 10), W('Riverside Park', -73.985, 40.80, 10), W('Hudson River Park', -74.012, 40.735, 5), W('The Battery finish', -74.017, 40.70, 5)] },
    { id: 'hadrian', name: 'Hadrian\u2019s Wall Path', group: 'journey', country: 'UK', km: 135,
      tag: 'Coast to coast along the Roman frontier, from Wallsend to Bowness-on-Solway.',
      wp: [W('Wallsend', -1.53, 54.99, 10), W('Newcastle', -1.61, 54.97, 20), W('Chollerford', -2.12, 55.03, 80), W('Housesteads Fort', -2.33, 55.013, 250), W('Sycamore Gap', -2.39, 55.004, 260), W('Gilsland', -2.58, 54.99, 150), W('Carlisle', -2.94, 54.89, 20), W('Bowness-on-Solway', -3.215, 54.95, 5)] },
    { id: 'c2c', name: 'Coast to Coast Walk', group: 'journey', country: 'UK', km: 293,
      tag: 'St Bees to Robin Hood\u2019s Bay through the Lake District, the Dales and the North York Moors.',
      wp: [W('St Bees', -3.6, 54.49, 10), W('Ennerdale', -3.40, 54.52, 120), W('Grasmere', -3.02, 54.46, 70), W('Patterdale', -2.93, 54.54, 150), W('Shap', -2.68, 54.53, 250), W('Kirkby Stephen', -2.35, 54.47, 180), W('Keld', -2.17, 54.405, 330), W('Richmond', -1.74, 54.40, 120), W('Osmotherley', -1.30, 54.37, 200), W('Glaisdale', -0.80, 54.44, 100), W('Robin Hood\u2019s Bay', -0.53, 54.43, 10)] },
    { id: 'gor', name: 'Great Ocean Road', group: 'journey', country: 'Australia', km: 243,
      tag: 'Torquay to Allansford along Victoria\u2019s coast, past the Twelve Apostles.',
      wp: [W('Torquay', 144.33, -38.33, 10), W('Lorne', 143.98, -38.54, 10), W('Apollo Bay', 143.67, -38.76, 10), W('Cape Otway', 143.51, -38.85, 100), W('Twelve Apostles', 143.10, -38.665, 50), W('Port Campbell', 142.99, -38.62, 10), W('Peterborough', 142.88, -38.60, 10), W('Allansford', 142.59, -38.39, 20)] },
    { id: 'jhbdbn', name: 'Johannesburg to Durban', group: 'journey', country: 'South Africa', km: 570,
      tag: 'Down the N3 from the highveld, over Van Reenen\u2019s Pass to the Indian Ocean.',
      wp: [W('Johannesburg', 28.05, -26.2, 1753), W('Heidelberg', 28.36, -26.50, 1520), W('Villiers', 28.6, -27.03, 1500), W('Harrismith', 29.13, -28.27, 1630), W('Van Reenen\u2019s Pass', 29.38, -28.37, 1680), W('Ladysmith', 29.78, -28.56, 1000), W('Estcourt', 29.87, -29.0, 1180), W('Mooi River', 29.99, -29.21, 1400), W('Pietermaritzburg', 30.38, -29.6, 650), W('Durban', 31.03, -29.86, 10)] },
    { id: 'lejog', name: 'Land\u2019s End to John o\u2019 Groats', group: 'journey', country: 'UK', km: 1407,
      tag: 'The length of Britain, from Cornwall to the far north of Scotland.',
      wp: [W('Land\u2019s End', -5.71, 50.07, 50), W('Exeter', -3.53, 50.72, 30), W('Bristol', -2.59, 51.45, 20), W('Shrewsbury', -2.75, 52.71, 70), W('Lancaster', -2.80, 54.05, 20), W('Carlisle', -2.94, 54.89, 20), W('Glasgow', -4.25, 55.86, 20), W('Fort William', -5.11, 56.82, 10), W('Inverness', -4.22, 57.48, 10), W('John o\u2019 Groats', -3.07, 58.64, 20)] },
    { id: 'jhbcpt', name: 'Johannesburg to Cape Town', group: 'journey', country: 'South Africa', km: 1400,
      tag: 'Down the N1 across the Free State and the Karoo to the Cape.',
      wp: [W('Johannesburg', 28.05, -26.2, 1753), W('Kroonstad', 27.23, -27.65, 1370), W('Bloemfontein', 26.21, -29.12, 1395), W('Colesberg', 25.1, -30.72, 1350), W('Three Sisters', 23.63, -31.89, 1100), W('Beaufort West', 22.58, -32.35, 850), W('Laingsburg', 20.86, -33.20, 650), W('Worcester', 19.45, -33.65, 220), W('Paarl', 19.0, -33.72, 200), W('Cape Town', 18.42, -33.92, 10)] },
    { id: 'teararoa', name: 'Te Araroa', group: 'journey', country: 'New Zealand', km: 3000,
      tag: 'The length of New Zealand, from Cape Reinga to Bluff.',
      wp: [W('Cape Reinga', 172.68, -34.43, 50), W('Auckland', 174.76, -36.85, 20), W('Hamilton', 175.28, -37.79, 40), W('Tongariro', 175.65, -39.13, 1900), W('', 175.2, -39.9, 300), W('Wellington', 174.78, -41.29, 10), W('Picton', 174.0, -41.29, 10), W('St Arnaud', 172.85, -41.80, 640), W('Arthur\u2019s Pass', 171.56, -42.94, 920), W('Lake Tekapo', 170.48, -44.0, 710), W('Wanaka', 169.13, -44.70, 300), W('Queenstown', 168.66, -45.03, 310), W('Bluff', 168.35, -46.60, 10)] },
    { id: 'route66', name: 'Route 66', group: 'journey', country: 'USA', km: 3940,
      tag: 'The Mother Road from Chicago to the Santa Monica Pier.',
      wp: [W('Chicago', -87.62, 41.88, 180), W('St Louis', -90.20, 38.63, 140), W('Joplin', -94.51, 37.08, 300), W('Tulsa', -95.99, 36.15, 220), W('Oklahoma City', -97.52, 35.47, 370), W('Amarillo', -101.83, 35.22, 1100), W('Albuquerque', -106.65, 35.08, 1620), W('Flagstaff', -111.65, 35.20, 2100), W('Kingman', -114.05, 35.19, 1000), W('Barstow', -117.02, 34.90, 700), W('Santa Monica Pier', -118.50, 34.01, 5)] },
    { id: 'pole2pole', name: 'North Pole to South Pole', group: 'classic', country: 'Arctic to Antarctica', km: 20004,
      tag: 'Top of the world to the bottom, through Europe and the length of Africa.',
      wp: [W('North Pole', 0, 89.9, 0), W('Svalbard', 15.6, 78.22, 10), W('Tromsø', 18.96, 69.65, 10), W('Oslo', 10.75, 59.91, 20), W('Berlin', 13.40, 52.52, 35), W('Rome', 12.5, 41.9, 20), W('Tunis', 10.18, 36.8, 10), W('Sahara', 9.5, 25.0, 600), W('N\u2019Djamena', 15.04, 12.13, 300), W('Kinshasa', 15.31, -4.32, 240), W('Windhoek', 17.08, -22.56, 1655), W('Cape Town', 18.42, -33.92, 10), W('Southern Ocean', 15, -55, 0), W('Antarctic coast', 10, -70.5, 500), W('', 5, -80, 2500), W('South Pole', 0, -89.9, 2835)] },
  ];

  // Open race: no route, just stack up kilometres before the end date the organiser picks.
  const stack = { id: 'stack', name: 'Rack \u2019em and Stack \u2019em', group: 'classic', country: 'Anywhere', km: 1000, kind: 'open', cat: 'Open',
    tag: 'No route, no finish line: whoever stacks the most kilometres by the end date wins.',
    pts: [[0, 0, 'Start'], [1000, 0, 'Goal']] };

  const hav = (a, b) => { const r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r, s = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 12742 * Math.asin(Math.min(1, Math.sqrt(s))); };
  const build = (d) => {
    const cum = [0];
    for (let i = 1; i < d.wp.length; i++) cum.push(cum[i - 1] + hav([d.wp[i - 1][1], d.wp[i - 1][2]], [d.wp[i][1], d.wp[i][2]]));
    const k = d.km / (cum[cum.length - 1] || 1), pts = [], via = {};
    let pend = [], gain = 0;
    d.wp.forEach((w, i) => {
      if (i) gain += Math.max(0, w[3] - d.wp[i - 1][3]);
      if (!w[0] && i && i < d.wp.length - 1) { pend.push([w[1], w[2], w[3]]); return; }
      if (pend.length) via[pts.length] = pend;
      pend = [];
      pts.push([+(cum[i] * k).toFixed(2), w[3], w[0] || ('Km ' + Math.round(cum[i] * k)), [w[1], w[2]]]);
    });
    return { id: d.id, name: d.name, tag: d.tag, metric: 'dist', target: d.km, sport: d.sport || 'any', kind: d.kind || 'land',
      group: d.group, country: d.country, gain: Math.round(gain), pts, via, lib: true };
  };
  window.RY_LIB = R.map(build).concat([{ ...stack, metric: 'dist', target: stack.km, sport: 'any', gain: 0, lib: true }]);
})();
