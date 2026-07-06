import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import { requireAuth, AuthRequest } from "./src/middleware/auth.ts";
import { getOrCreateUser, updateUserProfile, getUserProfile } from "./src/db/users.ts";

dotenv.config();

// Lazy-loaded GoogleGenAI Client
let aiClient: GoogleGenAI | null = null;
function getAI(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not defined. Please add your key in Settings > Secrets.");
    }
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));

  // API Route - Health Check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "CareerPilot AI API is active" });
  });

  // API Route - Sync User (Get or Create)
  app.post("/api/sync-user", requireAuth, async (req: AuthRequest, res) => {
    try {
      const { email, defaultProfile } = req.body;
      const uid = req.user!.uid;
      const user = await getOrCreateUser(uid, email, defaultProfile);
      res.json(user);
    } catch (error: any) {
      console.error("Sync User Error:", error);
      res.status(500).json({ error: error.message || "Failed to sync user." });
    }
  });

  // API Route - Update Profile
  app.post("/api/update-profile", requireAuth, async (req: AuthRequest, res) => {
    try {
      const updates = req.body;
      const uid = req.user!.uid;
      const user = await updateUserProfile(uid, updates);
      res.json(user);
    } catch (error: any) {
      console.error("Update Profile Error:", error);
      res.status(500).json({ error: error.message || "Failed to update profile." });
    }
  });

  // API Route - Get Profile
  app.get("/api/get-profile", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const user = await getUserProfile(uid);
      if (!user) {
        return res.status(404).json({ error: "Profile not found." });
      }
      res.json(user);
    } catch (error: any) {
      console.error("Get Profile Error:", error);
      res.status(500).json({ error: error.message || "Failed to get profile." });
    }
  });

  // API Route - Career Assessment
  app.post("/api/career-assessment", async (req, res) => {
    try {
      const { answers, currentLevel } = req.body;
      const ai = getAI();

      const prompt = `Perform a career assessment for a user with the following profile:
Current Level: ${currentLevel}
Quiz Answers:
${JSON.stringify(answers, null, 2)}

Provide high-quality career path recommendations. Output a clean JSON object with:
1. recommendedPaths: array of objects with (title, matchScore, description, averageSalary, growthOutlook, primarySkillsRequired)
2. keyStrengths: array of strings
3. growthAreas: array of strings
4. recommendations: array of strings (actionable next steps)`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedPaths: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    matchScore: { type: Type.INTEGER },
                    description: { type: Type.STRING },
                    averageSalary: { type: Type.STRING },
                    growthOutlook: { type: Type.STRING },
                    primarySkillsRequired: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["title", "matchScore", "description", "averageSalary", "growthOutlook", "primarySkillsRequired"],
                },
              },
              keyStrengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              growthAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["recommendedPaths", "keyStrengths", "growthAreas", "recommendations"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Career Assessment Error:", error);
      res.status(500).json({ error: error.message || "Failed to process career assessment." });
    }
  });

  // API Route - ATS Resume Checker & Enhancer
  app.post("/api/resume-ats", async (req, res) => {
    try {
      const { resumeText, targetJobTitle, targetJobDesc } = req.body;
      const ai = getAI();

      const prompt = `Analyze this resume and provide an ATS optimization report.
Resume Content:
${resumeText}

Target Job Title: ${targetJobTitle || "General (Not Specified)"}
Target Job Description: ${targetJobDesc || "General (Not Specified)"}

Provide an ATS score, improvement recommendations, skill extractions, and an AI-generated summary.
Output a clean JSON object containing:
1. atsScore: integer from 0 to 100
2. extractedSkills: array of strings (found in resume)
3. missingSkills: array of strings (valuable for target job but missing/weak in resume)
4. improvementSuggestions: array of objects with (category, impact, feedback) where category is "formatting" or "keywords" or "metrics" or "general", impact is "High" or "Medium" or "Low"
5. parsedSummary: string (AI-generated professional bio tailored to this user)
6. formattedResumeSuggestions: string (concrete advice on bullet-point changes or rewrites with metrics)`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              atsScore: { type: Type.INTEGER },
              extractedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvementSuggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    impact: { type: Type.STRING },
                    feedback: { type: Type.STRING },
                  },
                  required: ["category", "impact", "feedback"],
                },
              },
              parsedSummary: { type: Type.STRING },
              formattedResumeSuggestions: { type: Type.STRING },
            },
            required: ["atsScore", "extractedSkills", "missingSkills", "improvementSuggestions", "parsedSummary", "formattedResumeSuggestions"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Resume ATS Error:", error);
      res.status(500).json({ error: error.message || "Failed to analyze resume." });
    }
  });

  // API Route - Skill Gap Analyzer & Learning Roadmap Generator
  app.post("/api/skill-gap", async (req, res) => {
    try {
      const { currentSkills, targetRole } = req.body;
      const ai = getAI();

      const prompt = `Analyze the skill gap for an individual seeking to transition into the target role.
Current Skills: ${currentSkills.join(", ")}
Target Role: ${targetRole}

Perform a deep analysis of missing technical and soft skills, then create a personalized step-by-step learning roadmap with milestone resources.
Output a clean JSON object containing:
1. matchPercentage: integer (0 to 100)
2. presentSkills: array of strings
3. missingSkills: array of strings (critical gaps)
4. softSkillsGap: array of strings (soft skill gaps)
5. roadmapSteps: array of objects with (milestone, estimatedWeeks, topic, descriptions, resources) where milestone is string, estimatedWeeks is integer, topic is string, descriptions is array of strings, resources is array of strings (e.g. online courses, certifications, projects)
6. certificationSuggestions: array of strings`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              matchPercentage: { type: Type.INTEGER },
              presentSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              softSkillsGap: { type: Type.ARRAY, items: { type: Type.STRING } },
              roadmapSteps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    milestone: { type: Type.STRING },
                    estimatedWeeks: { type: Type.INTEGER },
                    topic: { type: Type.STRING },
                    descriptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    resources: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["milestone", "estimatedWeeks", "topic", "descriptions", "resources"],
                },
              },
              certificationSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["matchPercentage", "presentSkills", "missingSkills", "softSkillsGap", "roadmapSteps", "certificationSuggestions"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Skill Gap Error:", error);
      res.status(500).json({ error: error.message || "Failed to generate skill gap analysis." });
    }
  });

  // API Route - AI Mock Interview - Question Generator
  app.post("/api/mock-interview/questions", async (req, res) => {
    try {
      const { targetRole, difficulty, numQuestions } = req.body;
      const ai = getAI();

      const prompt = `Generate a set of professional mock interview questions for a candidate.
Target Role: ${targetRole}
Difficulty: ${difficulty || "Medium"}
Number of Questions: ${numQuestions || 5}

Create a balanced mix of technical questions, structural questions, and behavioral questions (S.T.A.R method).
Output a clean JSON object containing:
1. questions: array of objects with (id, type, text, hint, expectedPoints) where id is unique string, type is "technical" or "behavioral" or "situational", text is string, hint is string, expectedPoints is array of strings (what response should contain)`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    type: { type: Type.STRING },
                    text: { type: Type.STRING },
                    hint: { type: Type.STRING },
                    expectedPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["id", "type", "text", "hint", "expectedPoints"],
                },
              },
            },
            required: ["questions"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Interview Question Error:", error);
      res.status(500).json({ error: error.message || "Failed to generate interview questions." });
    }
  });

  // API Route - AI Mock Interview - Evaluator
  app.post("/api/mock-interview/evaluate", async (req, res) => {
    try {
      const { targetRole, QAs } = req.body; // QAs: Array of { question: string, answer: string }
      const ai = getAI();

      const prompt = `Evaluate these mock interview answers for a candidate interviewing for the role of ${targetRole}.
Responses to grade:
${JSON.stringify(QAs, null, 2)}

Provide scores, feedback, model answers, and performance badges.
Output a clean JSON object containing:
1. overallScore: integer from 0 to 100
2. communicationGrade: string (A, B, C, D, F)
3. technicalAccuracyGrade: string (A, B, C, D, F)
4. overallFeedback: string (detailed holistic review)
5. detailedAssessments: array of objects with (question, answer, score, feedback, suggestedModelAnswer) where score is integer 0-100, feedback is string, suggestedModelAnswer is string
6. recommendedBadges: array of strings (creative merit titles awarded, e.g. "STAR Storyteller", "Logical Architect", "Articulate Communicator")`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallScore: { type: Type.INTEGER },
              communicationGrade: { type: Type.STRING },
              technicalAccuracyGrade: { type: Type.STRING },
              overallFeedback: { type: Type.STRING },
              detailedAssessments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    answer: { type: Type.STRING },
                    score: { type: Type.INTEGER },
                    feedback: { type: Type.STRING },
                    suggestedModelAnswer: { type: Type.STRING },
                  },
                  required: ["question", "answer", "score", "feedback", "suggestedModelAnswer"],
                },
              },
              recommendedBadges: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["overallScore", "communicationGrade", "technicalAccuracyGrade", "overallFeedback", "detailedAssessments", "recommendedBadges"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Interview Evaluation Error:", error);
      res.status(500).json({ error: error.message || "Failed to evaluate mock interview." });
    }
  });

  // API Route - AI Career Chatbot
  app.post("/api/career-chat", async (req, res) => {
    try {
      const { messages, userProfile } = req.body;
      const ai = getAI();

      const history = messages.slice(0, -1).map((msg: any) => ({
        role: msg.sender === 'user' ? 'user' : 'model',
        parts: [{ text: msg.text }],
      }));
      const latestMessage = messages[messages.length - 1].text;

      const profileContext = userProfile ? `User Profile Info:
Name: ${userProfile.name}
Role Target: ${userProfile.targetRole}
Current Level: ${userProfile.currentLevel}
Skills: ${userProfile.skills?.join(", ")}
Resume ATS Score: ${userProfile.atsScore}%` : "No profile loaded yet.";

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: [
          ...history,
          { text: latestMessage }
        ],
        config: {
          systemInstruction: `You are "Navigator", the elite Career Advisor chatbot built into CareerPilot AI.
Your personality is professional, warm, highly supportive, and focused on pragmatic, high-impact advice.
Always anchor your advice based on standard career frameworks and the provided User Profile if available.
Keep your output formatted cleanly with Markdown bullet points. Speak directly, encourage networking, skill acquisition, and metrics-driven resume writing.
User context: ${profileContext}`,
        },
      });

      res.json({ reply: response.text || "I apologize, I am unable to process that request right now." });
    } catch (error: any) {
      console.error("Career Chat Error:", error);
      res.status(500).json({ error: error.message || "Failed to process chat response." });
    }
  });

  // API Route - Generate Mock Job Postings (Custom tailored by Gemini)
  app.post("/api/job-matching", async (req, res) => {
    try {
      const { skills, interests } = req.body;
      const ai = getAI();

      const prompt = `Generate a realistic list of 6 highly relevant job and internship opportunities matching this profile:
Skills: ${skills ? skills.join(", ") : "JavaScript, Project Management, HTML"}
Interests: ${interests ? interests.join(", ") : "AI, Tech, Creative, Startups"}

Output a clean JSON object containing:
1. jobs: array of objects with (id, title, company, location, salary, type, matchPercentage, matchReason, description, requirements, tags) where id is string, type is "Full-Time" or "Internship", salary is string, matchPercentage is integer 0-100, tags is array of strings`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              jobs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    company: { type: Type.STRING },
                    location: { type: Type.STRING },
                    salary: { type: Type.STRING },
                    type: { type: Type.STRING },
                    matchPercentage: { type: Type.INTEGER },
                    matchReason: { type: Type.STRING },
                    description: { type: Type.STRING },
                    requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                    tags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["id", "title", "company", "location", "salary", "type", "matchPercentage", "matchReason", "description", "requirements", "tags"],
                },
              },
            },
            required: ["jobs"],
          },
        },
      });

      const data = JSON.parse(response.text || "{}");
      res.json(data);
    } catch (error: any) {
      console.error("Job Matching Error:", error);
      res.status(500).json({ error: error.message || "Failed to fetch matches." });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
