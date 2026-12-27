interface PlaceRefusalRow { step: 'before' | 'dedicated' | 'node' | 'backup' | 'plan'; reason: string; label: string; hour: number; total: number; regions: Record<string, number> }
export interface PlaceRefusalView {
  since: number;
  /* fresh rooms none of the three tries took, since World started and in the last hour */
  failed: number;
  failedHour: number;
  rows: PlaceRefusalRow[];
  /* each region's last failed room, its three reasons together, newest first */
  last: { region: string; t: number; dedicated: string; node: string; backup: string }[];
}
