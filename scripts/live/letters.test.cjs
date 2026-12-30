const {test}=require('node:test')
const assert=require('node:assert/strict')
const {hasLetter}=require('./letters.cjs')

test('a measured final must include letters in the selected script',()=>{
  for(const lang of ['en','es','ar','fa']){
    const latin=lang==='en'||lang==='es'
    assert.equal(hasLetter('¿Qué?',lang),latin)
    assert.equal(hasLetter('عربي',lang),!latin)
    assert.equal(hasLetter('فارسی',lang),!latin)
    assert.equal(hasLetter('123 ۱۲۳ ١٢٣ ؟…',lang),false)
  }
})
