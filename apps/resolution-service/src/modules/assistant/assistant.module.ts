import { Module, forwardRef } from "@nestjs/common";
import { HttpModule } from "@nestjs/axios";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CaseModule } from "../case/case.module";
import { AssistantService } from "./application/assistant.service";
import { CaseContextService } from "./application/case-context.service";
import { EvidencePlannerAgent } from "./application/agents/planner.agent";
import { CriticAgent } from "./application/agents/critic.agent";
import { EvidenceToolbox } from "./application/tools/evidence-toolbox";
import { GeminiClient } from "./infrastructure/gemini.client";
import { GlmClient } from "./infrastructure/glm.client";
import { DeepSeekClient } from "./infrastructure/deepseek.client";
import {
  assistantLlmProvider,
  assistantTextLlmProvider,
} from "./infrastructure/llm.provider";
import { CaseAiAnalysisEntity } from "./infrastructure/analysis.entity";
import { CaseAiAgentStepEntity } from "./infrastructure/agent-step.entity";
import { CaseAiAnalysisRepository } from "./infrastructure/analysis.repository";
import { AssistantController } from "./presentation/assistant.controller";

/**
 * Trợ lý AI phân tích khiếu nại/tố cáo.
 *
 * Chỉ phụ thuộc CaseModule (đọc vụ việc) và HttpModule (gọi LLM qua REST +
 * các service khác qua IntegrationService). Không ghi/đổi trạng thái nghiệp vụ.
 *
 * **Nhà cung cấp LLM chọn bằng `AI_PROVIDER`** (mặc định `glm` = Zhipu GLM,
 * `gemini` = Google). Hai client đều thoả `AssistantLlmClient`, nên đổi provider
 * không phải sửa tầng nghiệp vụ — xem `infrastructure/llm.types.ts`.
 *
 * **Tầng đa tác nhân** (EvidencePlanner → Adjudicator → Critic) chạy trên client
 * văn bản riêng (`ASSISTANT_TEXT_LLM`): DeepSeek mặc định, tự lùi về client
 * vision khi thiếu `DEEPSEEK_API_KEY`. Ảnh bằng chứng luôn đi qua `ASSISTANT_LLM`.
 *
 * Module còn lưu bản phân tích vào `case_ai_analyses` và vết từng bước tác nhân
 * vào `case_ai_agent_steps` (chỉ dữ liệu đã ẩn danh) để `CaseService` gọi nền
 * (`triggerAutoAnalysis`) ngay khi có khiếu nại mới — admin chỉ đọc & duyệt.
 */
@Module({
  imports: [
    HttpModule,
    TypeOrmModule.forFeature([CaseAiAnalysisEntity, CaseAiAgentStepEntity]),
    forwardRef(() => CaseModule),
  ],
  controllers: [AssistantController],
  providers: [
    GeminiClient,
    GlmClient,
    DeepSeekClient,
    assistantLlmProvider,
    assistantTextLlmProvider,
    CaseContextService,
    EvidenceToolbox,
    EvidencePlannerAgent,
    CriticAgent,
    CaseAiAnalysisRepository,
    AssistantService,
  ],
  exports: [AssistantService],
})
export class AssistantModule {}
