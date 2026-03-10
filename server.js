const express = require("express");
const app = express();
app.use(express.json());

// 인메모리 Todo 저장소
let nextId = 1;
const todos = [];

// 할 일 목록 조회
app.get("/todos", (req, res) => {
  res.json(todos);
});

// 할 일 생성
app.post("/todos", (req, res) => {
  const todo = { id: nextId++, title: req.body.title, completed: false };
  todos.push(todo);
  res.status(201).json(todo);
});

// 할 일 수정
app.patch("/todos/:id", (req, res) => {
  const todo = todos.find((t) => t.id === Number(req.params.id));
  if (!todo) return res.status(404).json({ error: "Not found" });
  if (req.body.title !== undefined) todo.title = req.body.title;
  if (req.body.completed !== undefined) todo.completed = req.body.completed;
  res.json(todo);
});

// 할 일 삭제
app.delete("/todos/:id", (req, res) => {
  const idx = todos.findIndex((t) => t.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ error: "Not found" });
  todos.splice(idx, 1);
  res.json({ success: true });
});

app.listen(3000, () => {
  console.log("Todo API 서버 실행 중: http://localhost:3000");
});
