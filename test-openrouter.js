require("dotenv").config();

const OpenAI = require("openai");

const client = new OpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY
});

async function test() {
    try {
        const response = await client.chat.completions.create({
            model: "openai/gpt-4o-mini",
            messages: [
                {
                    role: "user",
                    content: "Hello! If you receive this, say OpenRouter is working."
                }
            ]
        });

        console.log(response.choices[0].message.content);

    } catch (error) {
        console.error("ERROR:");
        console.error(error);
    }
}

test();