import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerText, ownWords, questionIn } from './needs.ts'

test('a text that ends with a question asks it; one further up, in code or in an address does not', () => {
  assert.equal(questionIn('Done.\n\nThe page is up. **Which name** do you want?'), 'Which name do you want?')
  assert.equal(questionIn('Готово.\n\nДомен вільний. Купуємо? Скажіть, і я продовжу.'), 'Купуємо?')
  assert.equal(questionIn('- Is it blue?\n- Or red?'), 'Or red?')
  assert.equal(questionIn('Which one?\n\nI took the first.'), '')
  assert.equal(questionIn('See https://example.com/?a=1 for it.'), '')
  assert.equal(questionIn('It works:\n\n```\nwhat?\n```'), '')
  assert.equal(questionIn(''), '')
})

test('what an answer quotes is not the person\'s own word', () => {
  const need = { id: 'n1', kind: 'ask', text: 'Shall I open\na session for it?', options: ['Yes', 'No'], at: '' } as const
  assert.equal(answerText(need, 'No'), '> Shall I open a session for it?\nNo')
  assert.equal(ownWords(answerText(need, 'No')), 'No')
})
