require("dotenv").config();
const { OpenApi, HttpLlm } = require("@samchon/openapi");
const OpenAI = require("openai");
const fs = require("fs");
const readline = require("readline");

// ============================================================
// 1. Swagger 로드 → @samchon/openapi로 변환
// ============================================================
const swaggerPath = process.argv[2] || "./liveall.json";
const swagger = JSON.parse(fs.readFileSync(swaggerPath, "utf-8"));
const document = OpenApi.convert(swagger);
const application = HttpLlm.application({ document });

// 변환된 함수 정보를 LLM 컨텍스트용 텍스트로 구성
function buildApiContext() {
  let ctx = `# API: ${document.info?.title ?? "Unknown"}\n`;
  ctx += `${document.info?.description ?? ""}\n\n`;
  ctx += `Base URL: ${document.servers?.[0]?.url ?? "(없음)"}\n\n`;
  ctx += `## 엔드포인트 목록 (총 ${application.functions.length}개)\n\n`;

  for (const func of application.functions) {
    ctx += `### ${func.method.toUpperCase()} ${func.path}\n`;
    ctx += `- 함수명: ${func.name}\n`;
    ctx += `- 설명: ${func.description ?? "(없음)"}\n`;
    ctx += `- 파라미터 스키마:\n\`\`\`json\n${JSON.stringify(func.parameters, null, 2)}\n\`\`\`\n`;
    if (func.output) {
      ctx += `- 응답 스키마:\n\`\`\`json\n${JSON.stringify(func.output, null, 2)}\n\`\`\`\n`;
    }
    ctx += `\n`;
  }
  return ctx;
}

const apiContext = buildApiContext();

// ============================================================
// 2. OpenAI 채팅 세션
// ============================================================
const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const messages = [
  {
    role: "system",
    content: `당신은 API 문서 전문가입니다. 아래 Swagger/OpenAPI 문서를 분석한 결과를 바탕으로 사용자의 질문에 답변하세요.

규칙:
- API의 엔드포인트, 파라미터, 응답 형식 등을 정확하게 설명하세요.
- 사용자가 "어떻게 호출하냐"고 물으면 curl이나 fetch 예시 코드를 보여주세요.
- 한국어로 답변하세요.

${apiContext}`,
  },
];

// ============================================================
// 3. 대화형 CLI
// ============================================================
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

console.log(`\n📋 "${document.info?.title}" Swagger 문서가 로드되었습니다.`);
console.log(`   엔드포인트 ${application.functions.length}개 분석 완료.`);
console.log(`   API에 대해 자유롭게 질문하세요. (종료: Ctrl+C)\n`);

async function ask() {
  rl.question("질문> ", async (input) => {
    const trimmed = input.trim();
    if (!trimmed) return ask();

    messages.push({ role: "user", content: trimmed });

    try {
      const completion = await client.chat.completions.create({
        model: "gpt-4o-mini",
        messages,
      });

      const reply = completion.choices[0].message.content;
      messages.push({ role: "assistant", content: reply });

      console.log(`\n${reply}\n`);
    } catch (err) {
      console.error(`\n오류: ${err.message}\n`);
    }

    ask();
  });
}

ask();
