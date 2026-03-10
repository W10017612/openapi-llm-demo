const {
  OpenApi,
  HttpLlm,
  LlmTypeChecker,
} = require("@samchon/openapi");
const OpenAI = require("openai");
const fs = require("fs");

// ============================================================
// 1단계: OpenAPI 문서 로드 & emended 형식으로 변환
// ============================================================
const swagger = JSON.parse(fs.readFileSync("./openapi.json", "utf-8"));
const document = OpenApi.convert(swagger);

console.log("=== 1단계: OpenAPI → emended 변환 완료 ===\n");

// ============================================================
// 2단계: LLM 함수 호출 애플리케이션 생성
//   - separate: 이미지 등 LLM이 처리 못하는 파라미터를
//     사람이 별도로 채울 수 있도록 분리하는 옵션
// ============================================================
const application = HttpLlm.application({
  document,
  options: {
    separate: (schema) =>
      LlmTypeChecker.isString(schema) &&
      !!schema.contentMediaType?.startsWith("image"),
  },
});

console.log("=== 2단계: LLM 함수 목록 생성 완료 ===");
for (const func of application.functions) {
  console.log(`  [${func.method.toUpperCase()}] ${func.path} → ${func.name}`);
  console.log(`    설명: ${func.description || "(없음)"}`);
}
console.log();

// ============================================================
// 3단계: OpenAI GPT 연동 - 자연어 → 함수 호출 → API 실행
// ============================================================
async function chatWithOpenAI(userMessage) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.log("[OpenAI 모드] OPENAI_API_KEY가 설정되지 않았습니다.\n");
    return null;
  }

  const client = new OpenAI({ apiKey });

  // 변환된 함수들을 OpenAI tools 형식으로 매핑
  const tools = application.functions.map((func) => ({
    type: "function",
    function: {
      name: func.name,
      description: func.description ?? "",
      parameters: func.parameters,
    },
  }));

  console.log(`[OpenAI] 사용자: "${userMessage}"\n`);

  const completion = await client.chat.completions.create({
    model: "gpt-4o",
    messages: [
      {
        role: "system",
        content:
          "당신은 Todo API를 관리하는 어시스턴트입니다. 사용자의 요청에 맞는 API를 호출하세요.",
      },
      { role: "user", content: userMessage },
    ],
    tools,
  });

  const choice = completion.choices[0];
  if (choice.finish_reason !== "tool_calls" || !choice.message.tool_calls) {
    console.log(`[OpenAI] 응답: ${choice.message.content}\n`);
    return;
  }

  for (const toolCall of choice.message.tool_calls) {
    const funcName = toolCall.function.name;
    const args = JSON.parse(toolCall.function.arguments);

    console.log(`[OpenAI] 선택 함수: ${funcName}`);
    console.log(`[OpenAI] 생성 인자: ${JSON.stringify(args, null, 2)}`);

    const func = application.functions.find((f) => f.name === funcName);
    if (!func) {
      console.log(`  → 함수를 찾을 수 없습니다: ${funcName}\n`);
      continue;
    }

    // 검증 (validate) - 성공률 70% → 98% 개선의 핵심
    const validated = func.validate(args);
    if (!validated.success) {
      console.log(`[OpenAI] 검증 실패! 오류:`, validated.errors);
      console.log(`  → 이 오류 정보를 LLM에 다시 전달하여 재시도할 수 있습니다.\n`);
      continue;
    }

    // 실제 API 호출 실행
    const result = await HttpLlm.execute({
      connection: { host: "http://localhost:3000" },
      application,
      function: func,
      input: validated.data,
    });

    console.log(`[OpenAI] API 응답: ${JSON.stringify(result, null, 2)}\n`);
  }
}

// ============================================================
// 4단계: 시뮬레이션 모드 (API 키 없이 전체 흐름 데모)
// ============================================================
async function simulate() {
  console.log("=== 시뮬레이션: LLM이 함수를 호출하는 전체 과정 ===\n");

  // --- (A) 할 일 생성 ---
  const createFunc = application.functions.find(
    (f) => f.path === "/todos" && f.method === "post",
  );
  console.log(`[1] 사용자: "장보기를 할 일에 추가해줘"`);
  console.log(`    LLM 선택 → ${createFunc.name} [${createFunc.method.toUpperCase()}] ${createFunc.path}`);

  // LLM이 생성할 인자 (시뮬레이션)
  const createArgs = { body: { title: "장보기" } };
  console.log(`    LLM 생성 인자: ${JSON.stringify(createArgs)}`);

  // validate로 인자 검증
  const createValidated = createFunc.validate(createArgs);
  console.log(`    검증 결과: ${createValidated.success ? "통과" : "실패"}`);

  if (createValidated.success) {
    const created = await HttpLlm.execute({
      connection: { host: "http://localhost:3000" },
      application,
      function: createFunc,
      input: createValidated.data,
    });
    console.log(`    API 응답: ${JSON.stringify(created)}`);
  }

  // --- (B) 두 번째 할 일 생성 ---
  console.log();
  console.log(`[2] 사용자: "빨래하기도 추가해줘"`);

  const createArgs2 = { body: { title: "빨래하기" } };
  console.log(`    LLM 생성 인자: ${JSON.stringify(createArgs2)}`);

  const createValidated2 = createFunc.validate(createArgs2);
  if (createValidated2.success) {
    const created2 = await HttpLlm.execute({
      connection: { host: "http://localhost:3000" },
      application,
      function: createFunc,
      input: createValidated2.data,
    });
    console.log(`    API 응답: ${JSON.stringify(created2)}`);
  }

  // --- (C) 목록 조회 ---
  console.log();
  const getFunc = application.functions.find(
    (f) => f.path === "/todos" && f.method === "get",
  );
  console.log(`[3] 사용자: "지금 할 일 목록 보여줘"`);
  console.log(`    LLM 선택 → ${getFunc.name} [GET] /todos`);

  const list = await HttpLlm.execute({
    connection: { host: "http://localhost:3000" },
    application,
    function: getFunc,
    input: {},
  });
  console.log(`    API 응답: ${JSON.stringify(list, null, 2)}`);

  // --- (D) 할 일 완료 처리 ---
  console.log();
  const patchFunc = application.functions.find(
    (f) => f.path === "/todos/{id}" && f.method === "patch",
  );
  console.log(`[4] 사용자: "장보기 완료 처리해줘"`);
  console.log(`    LLM 선택 → ${patchFunc.name} [PATCH] /todos/{id}`);

  const patchArgs = { id: 1, body: { completed: true } };
  console.log(`    LLM 생성 인자: ${JSON.stringify(patchArgs)}`);

  const patchValidated = patchFunc.validate(patchArgs);
  console.log(`    검증 결과: ${patchValidated.success ? "통과" : "실패"}`);

  if (patchValidated.success) {
    const patched = await HttpLlm.execute({
      connection: { host: "http://localhost:3000" },
      application,
      function: patchFunc,
      input: patchValidated.data,
    });
    console.log(`    API 응답: ${JSON.stringify(patched)}`);
  }

  // --- (E) 검증 실패 시뮬레이션 ---
  console.log();
  console.log(`[5] 검증 실패 시뮬레이션 (잘못된 인자)`);
  const badArgs = { body: { title: 12345 } }; // title은 string이어야 함
  const badValidated = createFunc.validate(badArgs);
  console.log(`    잘못된 인자: ${JSON.stringify(badArgs)}`);
  console.log(`    검증 결과: ${badValidated.success ? "통과" : "실패"}`);
  if (!badValidated.success) {
    console.log(`    오류 상세:`);
    for (const err of badValidated.errors) {
      console.log(`      - path: ${err.path}, expected: ${err.expected}, value: ${err.value}`);
    }
    console.log(`    → 이 오류 정보를 LLM에 피드백하면 재시도 시 성공률 98%`);
  }

  // --- (F) 삭제 ---
  console.log();
  const deleteFunc = application.functions.find(
    (f) => f.path === "/todos/{id}" && f.method === "delete",
  );
  console.log(`[6] 사용자: "빨래하기 삭제해줘"`);
  console.log(`    LLM 선택 → ${deleteFunc.name} [DELETE] /todos/{id}`);

  const deleteArgs = { id: 2 };
  const deleteValidated = deleteFunc.validate(deleteArgs);
  if (deleteValidated.success) {
    const deleted = await HttpLlm.execute({
      connection: { host: "http://localhost:3000" },
      application,
      function: deleteFunc,
      input: deleteValidated.data,
    });
    console.log(`    API 응답: ${JSON.stringify(deleted)}`);
  }

  // --- 최종 목록 ---
  console.log();
  console.log(`[최종] 남은 할 일 목록:`);
  const finalList = await HttpLlm.execute({
    connection: { host: "http://localhost:3000" },
    application,
    function: getFunc,
    input: {},
  });
  console.log(`    ${JSON.stringify(finalList, null, 2)}`);
}

// ============================================================
// 실행
// ============================================================
async function main() {
  const userInput = process.argv[2] || "";

  // OpenAI API 키가 있으면 실제 LLM 연동
  if (process.env.OPENAI_API_KEY && userInput) {
    await chatWithOpenAI(userInput);
  } else {
    // 시뮬레이션 모드
    await simulate();
  }
}

main().catch(console.error);
