/**
 * Webde "Saydamlığı Azalt" ayarı yok: react-native-web `isReduceTransparencyEnabled`'ı tanımıyor ve cam kartlı her
 * ekran çöküyordu (28.11.2026). Tarayıcıda her zaman kapalı sayılır.
 */
export function useReduceTransparency(): boolean {
  return false;
}
