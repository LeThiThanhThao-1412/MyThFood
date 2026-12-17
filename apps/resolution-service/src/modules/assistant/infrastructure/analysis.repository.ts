import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { In, Repository } from "typeorm";
import { CaseAiAnalysisEntity } from "./analysis.entity";
import { CaseAiAgentStepEntity } from "./agent-step.entity";
import {
  AiAnalysisSource,
  AiReviewDecision,
  CaseAiAnalysisRecord,
  CaseAiListSummary,
  CaseAiSuggestion,
} from "../domain/assistant.types";
import {
  AgentStepsView,
  AiAgentId,
  AiAgentStep,
  AiAgentStepStatus,
  AiAgentTranscript,
} from "../domain/agent.types";

/** Lưu trữ bản phân tích AI của vụ việc (1 bản/vụ việc, ghi đè khi phân tích lại). */
@Injectable()
export class CaseAiAnalysisRepository {
  constructor(
    @InjectRepository(CaseAiAnalysisEntity)
    private readonly repo: Repository<CaseAiAnalysisEntity>,
    @InjectRepository(CaseAiAgentStepEntity)
    private readonly stepsRepo: Repository<CaseAiAgentStepEntity>,
  ) {}

  async saveAnalysis(input: {
    caseId: string;
    caseNumber: string;
    source: AiAnalysisSource;
    suggestion: CaseAiSuggestion;
  }): Promise<CaseAiAnalysisRecord> {
    const existing = await this.repo.findOne({
      where: { caseId: input.caseId },
    });

    const entity =
      existing ??
      this.repo.create({
        id: randomUUID(),
        caseId: input.caseId,
      } as Partial<CaseAiAnalysisEntity>);

    entity.caseNumber = input.caseNumber;
    entity.source = input.source;
    entity.model = input.suggestion.model;
    entity.verdict = input.suggestion.suggestedVerdict;
    entity.confidence = String(input.suggestion.confidence);
    entity.payload = input.suggestion as unknown as Record<string, unknown>;

    // Nội dung mới ⇒ vết duyệt cũ không còn giá trị, admin phải xem lại.
    entity.reviewDecision = null;
    entity.reviewedBy = null;
    entity.reviewedAt = null;
    entity.reviewNote = null;

    return this.toRecord(await this.repo.save(entity));
  }

  async findByCaseId(caseId: string): Promise<CaseAiAnalysisRecord | null> {
    const entity = await this.repo.findOne({ where: { caseId } });
    return entity ? this.toRecord(entity) : null;
  }

  /**
   * Bản rút gọn cho NHIỀU vụ việc (badge AI trên lưới vụ việc).
   *
   * Chỉ select các cột nhẹ + `summary` trong payload, không trả cả JSONB nặng.
   */
  async findSummaries(caseIds: string[]): Promise<CaseAiListSummary[]> {
    if (caseIds.length === 0) return [];
    const rows = await this.repo.find({
      select: {
        caseId: true,
        verdict: true,
        confidence: true,
        source: true,
        reviewDecision: true,
        createdAt: true,
        payload: true,
      },
      where: { caseId: In(caseIds) },
    });

    return rows.map((row) => ({
      caseId: row.caseId,
      verdict: row.verdict as CaseAiListSummary["verdict"],
      confidence: Number(row.confidence) || 0,
      summary: String((row.payload as any)?.summary ?? ""),
      source: row.source as AiAnalysisSource,
      reviewDecision: row.reviewDecision as AiReviewDecision | null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** Lưu quyết định duyệt/bỏ qua của admin. Trả `null` nếu vụ việc chưa có bản phân tích. */
  async saveReview(
    caseId: string,
    decision: AiReviewDecision,
    by: string,
    note: string | null,
  ): Promise<CaseAiAnalysisRecord | null> {
    const entity = await this.repo.findOne({ where: { caseId } });
    if (!entity) return null;

    entity.reviewDecision = decision;
    entity.reviewedBy = by;
    entity.reviewedAt = new Date();
    entity.reviewNote = note;

    return this.toRecord(await this.repo.save(entity));
  }

  /**
   * Lưu vết từng bước của tầng đa tác nhân cho một vụ việc.
   *
   * Mỗi vụ việc chỉ giữ **lượt chạy mới nhất** (xoá dòng cũ rồi ghi) — vết chỉ
   * để admin soi lại lần phân tích gần nhất, không phải lịch sử kiểm toán.
   * Bảng chỉ chứa dữ liệu đã ẩn danh (xem `agent-step.entity.ts`).
   */
  async saveAgentSteps(input: {
    caseId: string;
    caseNumber: string;
    transcript: AiAgentTranscript;
  }): Promise<void> {
    const { transcript } = input;
    await this.stepsRepo.delete({ caseId: input.caseId });
    if (transcript.steps.length === 0) return;

    const startedAt = transcript.startedAt
      ? new Date(transcript.startedAt)
      : null;
    const finishedAt = transcript.finishedAt
      ? new Date(transcript.finishedAt)
      : null;

    const rows = transcript.steps.map((step) =>
      this.stepsRepo.create({
        id: randomUUID(),
        runId: transcript.runId,
        caseId: input.caseId,
        caseNumber: input.caseNumber,
        seq: step.seq,
        round: step.round,
        agentId: step.agentId,
        provider: step.provider,
        model: step.model,
        status: step.status,
        durationMs: step.durationMs,
        promptChars: step.promptChars,
        outputChars: step.outputChars,
        inputDigest: step.inputDigest,
        outputSummary: step.outputSummary,
        warnings: step.warnings,
        pii: step.pii as unknown as Record<string, unknown>,
        promptTokens: step.promptTokens,
        completionTokens: step.completionTokens,
        totalTokens: step.totalTokens,
        runStartedAt: startedAt,
        runFinishedAt: finishedAt,
      }),
    );

    await this.stepsRepo.save(rows);
  }

  /**
   * Vết các bước của lượt phân tích gần nhất (null nếu chưa có).
   * Ném lỗi nếu bảng chưa được tạo — tầng service tự bắt và lùi về vết trong
   * `payload.agentTranscript`.
   */
  async findAgentSteps(caseId: string): Promise<AgentStepsView | null> {
    const rows = await this.stepsRepo.find({
      where: { caseId },
      order: { seq: "ASC", createdAt: "ASC" },
    });
    if (rows.length === 0) return null;

    const first = rows[0];
    const last = rows[rows.length - 1];
    // Dòng chắc chắn tồn tại (đã kiểm `rows.length === 0` ở trên); kiểm lại để
    // `noUncheckedIndexedAccess` không phàn nàn.
    if (!first || !last) return null;
    const steps: AiAgentStep[] = rows.map((row) => ({
      seq: row.seq,
      round: row.round,
      agentId: row.agentId as AiAgentId,
      provider: row.provider,
      model: row.model,
      status: row.status as AiAgentStepStatus,
      durationMs: row.durationMs,
      promptChars: row.promptChars,
      outputChars: row.outputChars,
      inputDigest: row.inputDigest,
      outputSummary: row.outputSummary,
      warnings: Array.isArray(row.warnings) ? row.warnings : [],
      pii: row.pii as unknown as AiAgentStep["pii"],
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      totalTokens: row.totalTokens,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      caseId,
      runId: first.runId,
      startedAt: first.runStartedAt ? first.runStartedAt.toISOString() : null,
      finishedAt: last.runFinishedAt ? last.runFinishedAt.toISOString() : null,
      rounds: Math.max(...rows.map((row) => row.round), 1),
      steps,
    };
  }

  private toRecord(entity: CaseAiAnalysisEntity): CaseAiAnalysisRecord {
    return {
      caseId: entity.caseId,
      caseNumber: entity.caseNumber,
      source: entity.source as AiAnalysisSource,
      createdAt: entity.createdAt.toISOString(),
      suggestion: entity.payload as unknown as CaseAiSuggestion,
      // Độ "cũ" do tầng service tính (so với phản hồi của bên bị khiếu nại).
      stale: false,
      review: entity.reviewDecision
        ? {
            decision: entity.reviewDecision as AiReviewDecision,
            by: entity.reviewedBy ?? "",
            at: (entity.reviewedAt ?? entity.updatedAt).toISOString(),
            note: entity.reviewNote ?? null,
          }
        : null,
    };
  }
}
