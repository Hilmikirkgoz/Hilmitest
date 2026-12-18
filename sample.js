// Uygulamayı denemek için örnek rota: kasabaları düz çizgiyle birleştirir, gerçek yol değildir.
// Kendi rotanı eklediğinde bu kullanılmaz.
export const SAMPLE_ROUTE = {
  name: 'Örnek: İstanbul - Ankara',
  source: 'örnek',
  points: [
    [40.9, 29.19], // Kartal
    [40.8028, 29.4307], // Gebze
    [40.7654, 29.9408], // İzmit
    [40.78, 30.4], // Adapazarı
    [40.8438, 31.1565], // Düzce
    [40.7395, 31.6116], // Bolu
    [40.8, 32.199], // Gerede
    [40.47, 32.65], // Kızılcahamam
    [39.9334, 32.8597], // Ankara
  ].map(([lat, lng]) => ({ lat, lng })),
};
