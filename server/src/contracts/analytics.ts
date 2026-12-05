export interface DailyPoint { date: string; sessions: number; buyers: number; revenue: number }
export interface Overview { revenue: number; sessions: number; cvr: number; questionRate: number; daily: DailyPoint[]; versions: number }
