"""Build the two small demo PDFs used by the example campaigns. All text is original to this project.

Usage:  python make_demo_pdfs.py [output-folder]      (needs PyMuPDF: python -m pip install pymupdf)

The PDFs are not committed to the repository; releases ship them in the demo ZIP.
"""
import sys
from pathlib import Path

import pymupdf

LEARNING = [
    ("Learning How to Learn", "A demo booklet for My Journey.\nCover page: PDF page 1."),
    ("How this demo is numbered", "This page is PDF page 2.\nPrinted page 1 is PDF page 3, so the campaign's pageOffset is 2."),
    # chapter 1, printed pages 1-4
    ("1. Recall beats rereading", "Reading a page again feels comfortable, because the words are familiar.\nFamiliar is not the same as known."),
    ("Close the book", "After a section, close the book and write down what you remember.\nThen open it and compare."),
    ("The struggle is the point", "If remembering takes effort, the effort is doing the work.\nAn easy review teaches very little."),
    ("Check yourself", "Take the Knowledge Check for chapter 1 in Code Studio."),
    # chapter 2, printed pages 5-8
    ("2. Spacing your practice", "One long evening of study fades quickly.\nThe same hours spread over a week fade more slowly."),
    ("Leave a gap", "Review after a day, then after a few days, then after a week.\nForgetting a little makes the next review count."),
    ("Mix it up", "Once two topics make sense, practise them side by side.\nChoosing the right method is a skill of its own."),
    ("Check yourself", "Take the Knowledge Check for chapter 2 in Code Studio."),
    # chapter 3, printed pages 9-12
    ("3. Explain it to someone", "Say the idea in plain words to a person who has not read it."),
    ("Find the gap", "The sentence you cannot finish marks the part you do not understand yet."),
    ("Boss: teach it back", "Explain one idea from this booklet, then record the task as self-assessed."),
    ("Where to go next", "Replace this booklet with your own PDF and write your own campaign."),
]

CONSOLE = [
    ("Console Basics", "A demo booklet for My Journey.\nPrinted page 1 is PDF page 2, so pageOffset is 1."),
    # chapter 1, printed pages 1-3
    ("1. Input and output", "A console program reads text and writes text.\nStart by running the setup check."),
    ("Writing and reading", "Console.WriteLine writes a line.\nConsole.ReadLine reads the line the user typed."),
    ("Challenge: greet by name", "Read a name and greet that person. Open the task in Code Studio."),
    # chapter 2, printed pages 4-6
    ("2. Repeating work", "A loop runs the same statements more than once."),
    ("for and while", "A for loop is handy when you know how many times to repeat.\nA while loop repeats as long as its condition is true."),
    ("Challenge and check", "Write the countdown program, then take the loops Knowledge Check."),
]


def build(path: Path, pages: list[tuple[str, str]]) -> None:
    doc = pymupdf.open()
    for number, (title, body) in enumerate(pages, start=1):
        page = doc.new_page(width=420, height=595)  # A5
        page.insert_textbox(pymupdf.Rect(40, 50, 380, 130), title, fontsize=20, fontname="hebo")
        page.insert_textbox(pymupdf.Rect(40, 150, 380, 500), body, fontsize=12, fontname="helv", lineheight=1.5)
        page.insert_textbox(pymupdf.Rect(40, 545, 380, 575), f"PDF page {number}", fontsize=9, fontname="helv", align=1)
    doc.save(path, deflate=True)
    doc.close()
    print(f"wrote {path} ({len(pages)} pages)")


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    build(out / "demo-learning-skills.pdf", LEARNING)
    build(out / "demo-console-basics.pdf", CONSOLE)
