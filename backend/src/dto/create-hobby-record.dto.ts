export interface CreateHobbyRecordDto {
  userId: number;
  hobbyId: number;
  title: string;
  content: string;
  activityDate: string;
  goalAchieved?: boolean;
}
