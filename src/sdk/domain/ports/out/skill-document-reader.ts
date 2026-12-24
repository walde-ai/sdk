/** Output port that reads the `SKILL.md` of a skill, which no module can import. */
export interface ISkillDocumentReader {
  /** The text of the file; null when there is none. */
  read(documentPath: string): string | null;
}
