/** Display names are separate from medicine IDs and clinical scoring identity. */
export function medicineDisplayName(medicine: { genericName: string }, brand?: string) {
  return brand?.trim() ? `${brand.trim()}（${medicine.genericName}）` : medicine.genericName;
}
